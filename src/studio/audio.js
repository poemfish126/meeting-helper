const FRAME_MS = 50;
const INPUT_RATE = 24000;
const BYTES_PER_FRAME = (INPUT_RATE * 2 * FRAME_MS) / 1000;

const MIN_THRESHOLD = 0.006;
const MAX_THRESHOLD = 0.03;

function rms(pcm) {
    const samples = Math.floor(pcm.length / 2);
    if (samples === 0) return 0;
    let sum = 0;
    for (let i = 0; i < samples; i++) {
        const value = pcm.readInt16LE(i * 2) / 32768;
        sum += value * value;
    }
    return Math.sqrt(sum / samples);
}

// Splits a continuous 24 kHz mono PCM16 stream into utterances. The threshold follows the
// noise floor, so a noisy call does not keep a segment open forever.
class Segmenter {
    constructor({ onStart, onSegment, silenceMs = 800, minSpeechMs = 250, maxSegmentMs = 25000, preRollMs = 300 } = {}) {
        this.onStart = onStart || (() => {});
        this.onSegment = onSegment || (() => {});
        this.silenceMs = silenceMs;
        this.minSpeechMs = minSpeechMs;
        this.maxSegmentMs = maxSegmentMs;
        this.preRollFrames = Math.ceil(preRollMs / FRAME_MS);
        this.pending = Buffer.alloc(0);
        this.noiseFloor = 0.002;
        this.reset();
    }

    reset() {
        this.speaking = false;
        this.frames = [];
        this.preRoll = [];
        this.voicedMs = 0;
        this.quietMs = 0;
    }

    feed(chunk) {
        this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
        while (this.pending.length >= BYTES_PER_FRAME) {
            const frame = Buffer.from(this.pending.subarray(0, BYTES_PER_FRAME));
            this.pending = this.pending.subarray(BYTES_PER_FRAME);
            this._frame(frame);
        }
    }

    _frame(frame) {
        const level = rms(frame);
        const threshold = Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, this.noiseFloor * 3));
        const voiced = level > threshold;
        if (!voiced) this.noiseFloor = this.noiseFloor * 0.95 + level * 0.05;

        if (!this.speaking) {
            this.preRoll.push(frame);
            if (this.preRoll.length > this.preRollFrames) this.preRoll.shift();
            if (!voiced) return;
            this.speaking = true;
            this.frames = this.preRoll;
            this.preRoll = [];
            this.voicedMs = FRAME_MS;
            this.quietMs = 0;
            this.onStart();
            return;
        }

        this.frames.push(frame);
        if (voiced) {
            this.voicedMs += FRAME_MS;
            this.quietMs = 0;
        } else {
            this.quietMs += FRAME_MS;
        }

        if (this.quietMs >= this.silenceMs || this.frames.length * FRAME_MS >= this.maxSegmentMs) this.flush();
    }

    // Emits whatever has been collected; called on silence and when capture stops.
    flush() {
        if (!this.speaking) return;
        const audio = Buffer.concat(this.frames);
        const valid = this.voicedMs >= this.minSpeechMs;
        this.reset();
        this.onSegment(valid ? audio : null);
    }
}

function resample24kTo16k(input) {
    const inputSamples = Math.floor(input.length / 2);
    const outputSamples = Math.floor((inputSamples * 2) / 3);
    const output = Buffer.alloc(outputSamples * 2);
    for (let i = 0; i < outputSamples; i++) {
        const position = i * 1.5;
        const index = Math.floor(position);
        const first = input.readInt16LE(index * 2);
        const second = index + 1 < inputSamples ? input.readInt16LE((index + 1) * 2) : first;
        output.writeInt16LE(Math.round(first + (position - index) * (second - first)), i * 2);
    }
    return output;
}

function toWav16k(pcm24k) {
    const pcm = resample24kTo16k(pcm24k);
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + pcm.length, 4);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(16000, 24);
    header.writeUInt32LE(32000, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(pcm.length, 40);
    return Buffer.concat([header, pcm]);
}

module.exports = { Segmenter, toWav16k, resample24kTo16k, rms };
