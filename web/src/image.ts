import { FULL, type Rect } from "./crop.ts";

const MAX_SIDE = 2000;

// Vẽ lại ảnh thành JPEG: xoay đúng chiều, cắt, thu nhỏ cho nhẹ, và đổi HEIC của iPhone sang định dạng
// mà AI đọc được. Luôn làm từ ảnh gốc, nên cắt sát thì chữ vẫn nét và xoay nhiều lần không bị mờ dần.
export async function toJpeg(source: Blob, quarterTurns = 0, crop: Rect = FULL): Promise<Blob> {
  const url = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();

    const sideways = quarterTurns % 2 !== 0;
    const fullW = sideways ? img.naturalHeight : img.naturalWidth;
    const fullH = sideways ? img.naturalWidth : img.naturalHeight;
    const scale = Math.min(1, MAX_SIDE / Math.max(crop.w * fullW, crop.h * fullH));

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(crop.w * fullW * scale);
    canvas.height = Math.round(crop.h * fullH * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff"; // PNG trong suốt không bị thành nền đen
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.translate((0.5 - crop.x) * fullW, (0.5 - crop.y) * fullH); // gốc toạ độ ở tâm ảnh
    ctx.rotate((quarterTurns * Math.PI) / 2);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

    return await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/jpeg", 0.88),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
