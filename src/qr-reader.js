/** Read QR locally, without uploading camera frames or images. */
export async function readQrFromSource(source, options = {}) {
  const detector = options.BarcodeDetector ?? globalThis.BarcodeDetector;
  if (typeof detector === 'function') {
    try {
      const found = await new detector({ formats: ['qr_code'] }).detect(source);
      if (found?.[0]?.rawValue) return found[0].rawValue;
    } catch { /* Continue to the canvas fallback. */ }
  }
  const decode = options.jsQR ?? globalThis.jsQR;
  if (typeof decode !== 'function') throw new Error('No hay un lector QR compatible. Pega el enlace de pago SEP-7.');
  const doc = options.document ?? globalThis.document;
  if (!doc?.createElement) throw new Error('El lector QR requiere un navegador compatible.');
  const rawWidth = source.videoWidth || source.naturalWidth || source.width;
  const rawHeight = source.videoHeight || source.naturalHeight || source.height;
  if (!rawWidth || !rawHeight) return null;
  // Downsample large images to bound CPU and memory.
  const factor = Math.min(1, 1024 / Math.max(rawWidth, rawHeight));
  const width = Math.max(1, Math.floor(rawWidth * factor));
  const height = Math.max(1, Math.floor(rawHeight * factor));
  const canvas = doc.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d',{ willReadFrequently: true });
  if (!ctx) throw new Error('No se puede abrir el lector QR en este dispositivo.');
  ctx.drawImage(source,0,0,width,height);
  const frame=ctx.getImageData(0,0,width,height);
  return decode(frame.data,width,height,{inversionAttempts:'attemptBoth'})?.data || null;
}
