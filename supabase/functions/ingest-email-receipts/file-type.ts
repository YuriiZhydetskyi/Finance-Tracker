// Decides what a file is by its first bytes. The type a mail or Drive declares is
// only a label: supermarket receipts arrive as application/octet-stream PDFs, and
// a renamed file can claim anything.

export type SupportedMimeType = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

export type DetectedFile =
  { kind: 'supported'; mimeType: SupportedMimeType } | { kind: 'unsupported'; name: string | null };

export const FILE_EXTENSIONS: Record<SupportedMimeType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const HEIF_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);

export function detectFile(bytes: Uint8Array): DetectedFile {
  if (isPdf(bytes)) return supported('application/pdf');
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return supported('image/jpeg');
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return supported('image/png');
  }
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
    return supported('image/webp');
  }
  if (ascii(bytes, 4, 8) === 'ftyp' && HEIF_BRANDS.has(ascii(bytes, 8, 12))) {
    return { kind: 'unsupported', name: 'heic' };
  }
  return { kind: 'unsupported', name: null };
}

export function isPdf(bytes: Uint8Array): boolean {
  return ascii(bytes, 0, 5) === '%PDF-';
}

function supported(mimeType: SupportedMimeType): DetectedFile {
  return { kind: 'supported', mimeType };
}

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}
