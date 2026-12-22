// Renderer side of studio sessions: audio capture and access to the main process.
(() => {
    const { ipcRenderer: ipc } = require('electron');
    let temporaryMic = false;

    async function call(channel, ...args) {
        const result = await ipc.invoke(`studio:${channel}`, ...args);
        if (!result.success) {
            const error = new Error(result.error);
            error.cancelled = result.cancelled;
            throw error;
        }
        return result.data;
    }

    async function openMicrophone() {
        if (micCapture) return;
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: { sampleRate: SAMPLE_RATE, channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false,
        });
        setupLinuxMicProcessing(stream); // despite its name, used on every platform
    }

    function closeMicrophone() {
        if (!micCapture) return;
        micAudioProcessor?.disconnect();
        micAudioProcessor = null;
        micCapture.stream.getTracks().forEach(track => track.stop());
        micCapture.context.close();
        micCapture = null;
    }

    async function startAudio(sources) {
        const warnings = [];
        if (sources !== 'me') {
            try {
                if (isMacOS) {
                    const result = await ipc.invoke('start-macos-audio');
                    if (!result.success) throw new Error(result.error || 'the capture helper did not start');
                } else {
                    // Loopback audio is only offered together with a screen stream
                    mediaStream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 1 }, audio: true });
                    if (!mediaStream.getAudioTracks().length) throw new Error('no audio was shared');
                    setupWindowsLoopbackProcessing();
                }
            } catch (error) {
                warnings.push(`System audio: ${error.message}`);
            }
        }
        if (sources !== 'them') {
            try {
                await openMicrophone();
            } catch (error) {
                warnings.push(`Microphone: ${error.message}`);
            }
        }
        return warnings;
    }

    async function start() {
        const session = await call('start');
        const warnings = await startAudio(session.sources);
        return { ...session, warnings };
    }

    async function stop() {
        temporaryMic = false;
        stopCapture();
        await call('stop');
    }

    // Push to talk also works when the session itself does not listen to the microphone
    ipc.on('studio:event', async (_, event) => {
        if (event.type !== 'ptt') return;
        if (event.active && !micCapture) {
            temporaryMic = true;
            try {
                await openMicrophone();
            } catch (error) {
                temporaryMic = false;
                meetingHelper.setStatus(`Microphone: ${error.message}`);
            }
        } else if (!event.active && temporaryMic) {
            temporaryMic = false;
            closeMicrophone();
        }
    });

    window.meetingHelper.studio = {
        call,
        start,
        stop,
        onEvent(listener) {
            const wrapped = (_, event) => listener(event);
            ipc.on('studio:event', wrapped);
            return () => ipc.removeListener('studio:event', wrapped);
        },
    };
})();
