// DeepSeek 官方工具：语音识别（ASR）与语音合成（TTS）。
// 只用 DEEPSEEK_TOOLS_API_KEY（cfg.dsTools），不用于模型推理；key 不出服务端。
// 官方文档（2026-11-19 用 curl 核对）：
//   ASR：POST {base}/v1/tools/asr，multipart/form-data 的 file 字段，返回 {request_id,text,duration_ms}；
//        仅接受 16-bit PCM WAV 或 Ogg Opus，≤8MiB、≤120 秒。
//   TTS：POST {base}/v1/tools/tts，JSON {text, voice_id, format}，直接返回音频字节；
//        voice_id 只有 stella（女声，默认）/ tide（男声），format wav（默认，audio/wav）或 pcm。
export const ASR_MAX_BYTES = 8 * 1024 * 1024;
export const TTS_MAX_CHARS = 600;
export const VOICES = ['stella', 'tide'];
const DEFAULT_BASE = 'https://api.deepseek.com';

export class VoiceError extends Error {
  constructor(message, code = 'voice_failed', status = 502) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function baseUrl(cfg) {
  return String(cfg?.baseUrl || DEFAULT_BASE).replace(/\/+$/, '');
}

function assertConfigured(cfg) {
  if (!cfg?.apiKey) throw new VoiceError('voice not configured', 'voice_not_configured', 503);
}

// 音频扩展名只用于 multipart 文件名；上游按文件内容识别格式，不按后缀。
function filenameFor(mimeType) {
  const m = /^audio\/(webm|wav|x-wav|ogg|mpeg|mp4|aac|flac)$/.exec(mimeType || '');
  const ext = m ? m[1].replace('x-wav', 'wav').replace('mpeg', 'mp3').replace('mp4', 'm4a') : 'bin';
  return `speech.${ext}`;
}

// 非流式识别：整段音频一次上传，返回 { text }。上游识别失败一律收敛为 voice_failed，不泄露上游错误体。
export async function asr(cfg, audioBuffer, mimeType, fetchImpl = fetch) {
  assertConfigured(cfg);
  const buf = Buffer.isBuffer(audioBuffer) ? audioBuffer : Buffer.from(audioBuffer || []);
  if (!buf.length) throw new VoiceError('empty audio', 'bad_request', 400);
  if (buf.length > ASR_MAX_BYTES) throw new VoiceError('audio too large', 'too_large', 413);
  const form = new FormData();
  // 类型原样透传（浏览器录音常见 audio/webm；官方只收 WAV / Ogg Opus，其他格式由上游判定）
  form.append('file', new Blob([buf], { type: mimeType || 'application/octet-stream' }), filenameFor(mimeType));
  let res;
  try {
    res = await fetchImpl(`${baseUrl(cfg)}/v1/tools/asr`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(120000),
    });
  } catch {
    throw new VoiceError('asr request failed');
  }
  if (!res.ok) throw new VoiceError(`asr HTTP ${res.status}`);
  let data;
  try { data = await res.json(); } catch { throw new VoiceError('asr response not json'); }
  const text = typeof data?.text === 'string' ? data.text.trim() : '';
  if (!text) throw new VoiceError('asr empty transcript');
  return { text };
}

// 整段合成：返回上游 Response（调用方透传 Content-Type 并输出字节），音频格式默认 wav。
export async function tts(cfg, text, voice = 'stella', fetchImpl = fetch) {
  assertConfigured(cfg);
  const clean = Array.from(String(text ?? '')).slice(0, TTS_MAX_CHARS).join('').trim();
  if (!clean) throw new VoiceError('empty text', 'bad_request', 400);
  const voiceId = VOICES.includes(voice) ? voice : 'stella';
  let res;
  try {
    res = await fetchImpl(`${baseUrl(cfg)}/v1/tools/tts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: clean, voice_id: voiceId, format: 'wav' }),
      signal: AbortSignal.timeout(60000),
    });
  } catch {
    throw new VoiceError('tts request failed');
  }
  if (!res.ok) throw new VoiceError(`tts HTTP ${res.status}`);
  return res;
}

// 上游把 WAV 当流写入，RIFF 和末尾 data 的尺寸可能用 0xffffffff 占位。
// 只修占位字段；按 RIFF 的偶字节对齐遍历，保留附加 chunk 和正常 WAV。
export function normalizeWav(buf) {
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return buf;
  if (buf.readUInt32LE(4) === 0xffffffff) buf.writeUInt32LE(buf.length - 8, 4);
  for (let offset = 12; offset + 8 <= buf.length;) {
    const size = buf.readUInt32LE(offset + 4);
    if (buf.toString('ascii', offset, offset + 4) === 'data') {
      if (size === 0xffffffff) buf.writeUInt32LE(buf.length - offset - 8, offset + 4);
      break;
    }
    offset += 8 + size + (size % 2);
  }
  return buf;
}
