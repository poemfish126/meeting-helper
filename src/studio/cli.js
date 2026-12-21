const os = require('os');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { tokenizeCommand } = require('./curl');

// Prompts contain untrusted text (transcripts, screens, files), so agents run without tools
// where they allow it, in an empty directory, with the prompt on stdin and never through a shell.
const CLI_TOOLS = {
    'claude-code': {
        command: 'claude',
        args: ({ system, model }) => [
            '-p',
            '--output-format',
            'stream-json',
            '--include-partial-messages',
            '--verbose',
            '--tools',
            '',
            '--strict-mcp-config',
            '--setting-sources',
            '',
            '--no-session-persistence',
            '--system-prompt',
            system,
            ...(model ? ['--model', model] : []),
        ],
        separateSystem: true,
        parseLine: line => {
            const event = JSON.parse(line);
            if (event.type === 'stream_event' && event.event?.delta?.type === 'text_delta') return { text: event.event.delta.text };
            if (event.type === 'result' && event.is_error) return { error: event.result || 'Claude Code reported an error' };
            return {};
        },
    },
    codex: {
        command: 'codex',
        args: ({ model }) => ['exec', '--sandbox', 'read-only', '--skip-git-repo-check', ...(model ? ['--model', model] : []), '-'],
    },
    'gemini-cli': { command: 'gemini', args: ({ model }) => (model ? ['-m', model] : []) },
    'qwen-code': { command: 'qwen', args: ({ model }) => (model ? ['-m', model] : []) },
};

// Apps started from Finder get a minimal PATH that misses Homebrew and npm installs.
function searchPath() {
    const extra =
        process.platform === 'win32'
            ? []
            : [
                  '/opt/homebrew/bin',
                  '/usr/local/bin',
                  path.join(os.homedir(), '.local/bin'),
                  path.join(os.homedir(), '.npm-global/bin'),
                  path.join(os.homedir(), '.bun/bin'),
              ];
    return [...new Set([...(process.env.PATH || '').split(path.delimiter), ...extra])].filter(Boolean).join(path.delimiter);
}

function findExecutable(command) {
    if (path.isAbsolute(command)) return fs.existsSync(command) ? command : null;
    const names = process.platform === 'win32' ? [`${command}.exe`, command] : [command];
    for (const directory of searchPath().split(path.delimiter)) {
        for (const name of names) {
            const candidate = path.join(directory, name);
            if (fs.existsSync(candidate)) return candidate;
        }
    }
    return null;
}

function runCli({ tool, customCommand, system, prompt, model, signal, onText }) {
    let definition = CLI_TOOLS[tool];
    if (tool === 'custom-cli') {
        const [command, ...args] = tokenizeCommand(customCommand || '');
        if (!command) throw new Error('No command configured');
        definition = { command, args: () => args };
    }
    if (!definition) throw new Error(`Unknown CLI: ${tool}`);
    const executable = findExecutable(definition.command);
    if (!executable) throw new Error(`"${definition.command}" was not found. Install it and sign in first.`);

    const workingDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-cli-'));
    const input = definition.separateSystem ? prompt : `${system}\n\n${prompt}`;

    return new Promise((resolve, reject) => {
        const child = spawn(executable, definition.args({ system, model }), {
            cwd: workingDirectory,
            env: { ...process.env, PATH: searchPath() },
            stdio: ['pipe', 'pipe', 'pipe'],
            signal,
            windowsHide: true,
        });
        let output = '';
        let errorOutput = '';
        let remainder = '';
        let reported = null;

        child.stdout.setEncoding('utf8');
        child.stdout.on('data', data => {
            if (!definition.parseLine) {
                output += data;
                onText(output);
                return;
            }
            const lines = (remainder + data).split('\n');
            remainder = lines.pop();
            for (const line of lines) {
                if (!line.trim()) continue;
                try {
                    const { text, error } = definition.parseLine(line);
                    if (error) reported = error;
                    if (text) {
                        output += text;
                        onText(output);
                    }
                } catch {
                    // Not a JSON event line.
                }
            }
        });
        child.stderr.on('data', data => {
            errorOutput = (errorOutput + data).slice(-2000);
        });
        child.stdin.on('error', () => {}); // the process may exit before reading everything
        child.on('error', error => {
            fs.rmSync(workingDirectory, { recursive: true, force: true });
            reject(error);
        });
        child.on('close', code => {
            fs.rmSync(workingDirectory, { recursive: true, force: true });
            if (reported || code !== 0) reject(new Error(reported || errorOutput.trim() || `${definition.command} exited with code ${code}`));
            else resolve(output.trim());
        });
        child.stdin.end(input);
    });
}

module.exports = { CLI_TOOLS, findExecutable, runCli };
