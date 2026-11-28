const pngSignature = [0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a];

export function assetMime(bytes) {
  if (pngSignature.every((byte, index) => bytes[index] === byte)) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (new TextDecoder().decode(bytes.subarray(0,1024)).includes('%PDF-')) return 'application/pdf';
  return null;
}
