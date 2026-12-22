const MAX_SIDE = 2000;

// Vẽ lại ảnh thành JPEG: thu nhỏ cho nhẹ, xoay đúng chiều, và đổi HEIC của iPhone
// sang định dạng mà AI đọc được.
export async function toJpeg(source: Blob, quarterTurns = 0): Promise<Blob> {
  const url = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();

    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const sideways = quarterTurns % 2 !== 0;

    const canvas = document.createElement("canvas");
    canvas.width = sideways ? h : w;
    canvas.height = sideways ? w : h;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff"; // PNG trong suốt không bị thành nền đen
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((quarterTurns * Math.PI) / 2);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);

    return await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/jpeg", 0.88),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
