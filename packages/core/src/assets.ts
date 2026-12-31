import { writeBinaryFile } from './binary.js';

export interface AssetProvider {
  baseUrl?: string;
  apiKey?: string;
  imageModel?: string;
  speechModel?: string;
}

export interface GenerateImageOptions {
  provider?: AssetProvider;
  baseUrl?: string;
  apiKey?: string;
  prompt: string;
  model?: string;
  size?: string;
  root?: unknown;
  out?: string;
}

export interface GenerateSpeechOptions {
  provider?: AssetProvider;
  baseUrl?: string;
  apiKey?: string;
  text: string;
  model?: string;
  voice?: string;
  format?: string;
  root?: unknown;
  out?: string;
}

export interface AssetResult {
  path: string;
  mime: string;
  bytes: number;
  url?: string;
}

function providerBaseUrl(opts: { provider?: AssetProvider; baseUrl?: string }): string | undefined {
  return opts.baseUrl ?? opts.provider?.baseUrl;
}

function providerApiKey(opts: { provider?: AssetProvider; apiKey?: string }): string | undefined {
  return opts.apiKey ?? opts.provider?.apiKey;
}

function normalizeBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

export async function generateImage(options: GenerateImageOptions): Promise<AssetResult> {
  const baseUrl = providerBaseUrl(options);
  const apiKey = providerApiKey(options);
  if (!baseUrl) throw new Error('this provider cannot generate images: no baseUrl');
  const model = options.model ?? options.provider?.imageModel;
  if (!model) throw new Error('this provider cannot generate images: no image model configured');

  const root = options.root ?? process.cwd();
  const out = options.out ?? `assets/image-${Date.now()}.png`;
  const endpoint = `${normalizeBase(baseUrl)}/images/generations`;
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({ model, prompt: options.prompt, size: options.size ?? '1024x1024', n: 1, response_format: 'b64_json' }),
    });
  } catch (err: any) {
    throw new Error(`image generation request failed: ${err?.message ?? err}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`image generation failed: HTTP ${res.status} ${text}`.trim());
  }
  const json: any = await res.json().catch(() => null);
  const b64 = json?.data?.[0]?.b64_json;
  if (typeof b64 !== 'string' || b64.length === 0) {
    throw new Error('image generation failed: no image data returned');
  }
  const saved = writeBinaryFile(root, out, b64, { encoding: 'base64', mime: 'image/png' });
  return { path: saved.path, mime: saved.mime, bytes: saved.bytes };
}

export async function generateSpeech(options: GenerateSpeechOptions): Promise<AssetResult> {
  const baseUrl = providerBaseUrl(options);
  const apiKey = providerApiKey(options);
  if (!baseUrl) throw new Error('this provider cannot generate audio: no baseUrl');
  const model = options.model ?? options.provider?.speechModel;
  if (!model) throw new Error('this provider cannot generate audio: no speech model configured');

  const root = options.root ?? process.cwd();
  const format = options.format ?? 'mp3';
  const out = options.out ?? `assets/speech-${Date.now()}.${format}`;
  const endpoint = `${normalizeBase(baseUrl)}/audio/speech`;
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({ model, input: options.text, voice: options.voice ?? 'alloy', response_format: format }),
    });
  } catch (err: any) {
    throw new Error(`speech generation request failed: ${err?.message ?? err}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`speech generation failed: HTTP ${res.status} ${text}`.trim());
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength === 0) throw new Error('speech generation failed: empty audio response');
  const mime = format === 'wav' ? 'audio/wav' : format === 'ogg' ? 'audio/ogg' : 'audio/mpeg';
  const saved = writeBinaryFile(root, out, buf, { mime });
  return { path: saved.path, mime: saved.mime, bytes: saved.bytes };
}

// Aliases
export const generateImageAsset = generateImage;
export const generateSpeechAsset = generateSpeech;
export const createImage = generateImage;
export const createSpeech = generateSpeech;
export const textToSpeech = generateSpeech;
export const imageGenerate = generateImage;
export const generateAudio = generateSpeech;
