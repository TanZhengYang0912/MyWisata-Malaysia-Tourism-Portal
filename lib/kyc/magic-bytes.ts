type Signature = { offset: number; bytes: readonly number[] };

const SIGNATURES: Record<string, readonly Signature[]> = {
  'image/jpeg':      [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }],
  'image/png':       [{ offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }],
  'application/pdf': [{ offset: 0, bytes: [0x25, 0x50, 0x44, 0x46] }],
  // ZIP local file header: "PK" followed by bytes 03 04 (vendor digital downloads).
  'application/zip': [{ offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04] }],
  // WEBP is a RIFF container — "RIFF" at 0 alone also matches WAV/AVI, so this
  // also checks the "WEBP" format tag at offset 8.
  'image/webp':      [{ offset: 0, bytes: [0x52, 0x49, 0x46, 0x46] }, { offset: 8, bytes: [0x57, 0x45, 0x42, 0x50] }],
  // WebM uses an EBML container header.
  'video/webm':      [{ offset: 0, bytes: [0x1a, 0x45, 0xdf, 0xa3] }],
};

const MP4_BRANDS = new Set([
  'isom', 'iso2', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'qt  ', 'msnv',
]);

function isMp4Container(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  // ISO BMFF starts with a 4-byte box size followed by ASCII "ftyp" and a 4-byte major brand.
  if (bytes[4] !== 0x66 || bytes[5] !== 0x74 || bytes[6] !== 0x79 || bytes[7] !== 0x70) {
    return false;
  }
  const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  return MP4_BRANDS.has(brand);
}

export async function validateMagicBytes(
  buffer: ArrayBuffer,
  claimedType: string,
): Promise<boolean> {
  const bytes = new Uint8Array(buffer);
  if (claimedType === 'video/mp4') {
    return isMp4Container(bytes);
  }
  const checks = SIGNATURES[claimedType];
  if (!checks) return false;
  return checks.every(
    ({ offset, bytes: sig }) => bytes.length >= offset + sig.length && sig.every((b, i) => bytes[offset + i] === b),
  );
}
