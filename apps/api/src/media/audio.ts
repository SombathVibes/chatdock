import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import bundled from 'ffmpeg-static';

const packaged = bundled as unknown as string | null;
/** Set FFMPEG_PATH to use another copy; ffmpeg-static ships one for this system. */
const FFMPEG = () => process.env.FFMPEG_PATH || (packaged && existsSync(packaged) ? packaged : 'ffmpeg');
const TIMEOUT_MS = 30_000;

/**
 * Convert any recorded audio (Chrome WebM, Safari MP4, Firefox Ogg) to OGG/Opus mono,
 * the only format Telegram shows as a real voice message (with waveform).
 */
export function toOggOpus(input: Buffer): Promise<Buffer> {
  return run(input, ['-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', '-f', 'ogg']);
}

/** Convert a recording to MP3, which Facebook Messenger plays as an audio message. */
export function toMp3(input: Buffer): Promise<Buffer> {
  return run(input, ['-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '64k', '-f', 'mp3']);
}

function run(input: Buffer, outputArgs: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const ff = spawn(FFMPEG(), ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vn', ...outputArgs, 'pipe:1'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    let err = '';
    const timer = setTimeout(() => ff.kill('SIGKILL'), TIMEOUT_MS);
    ff.stdout.on('data', (c: Buffer) => out.push(c));
    ff.stderr.on('data', (c: Buffer) => (err += c.toString()).length > 4000 && (err = err.slice(-4000)));
    ff.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`ffmpeg not available: ${e.message}`));
    });
    ff.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && out.length) resolve(Buffer.concat(out));
      else reject(new Error(`ffmpeg failed (${code}): ${err.trim().split('\n').pop() ?? ''}`));
    });
    ff.stdin.on('error', () => {}); // ffmpeg may close stdin early on bad input; 'close' reports it
    ff.stdin.end(input);
  });
}
