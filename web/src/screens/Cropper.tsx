import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { drag, type Grip, type Rect } from "../crop.ts";

const CORNERS: [Grip, string][] = [
  ["nw", "Góc trên bên trái"],
  ["ne", "Góc trên bên phải"],
  ["sw", "Góc dưới bên trái"],
  ["se", "Góc dưới bên phải"],
];
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-0.02, 0],
  ArrowRight: [0.02, 0],
  ArrowUp: [0, -0.02],
  ArrowDown: [0, 0.02],
};
const percent = (n: number) => `${n * 100}%`;

export function Cropper({ url, initial, onDone, onCancel }: {
  url: string;
  initial: Rect;
  onDone: (rect: Rect) => void;
  onCancel: () => void;
}) {
  const [rect, setRect] = useState(initial);
  const frame = useRef<HTMLDivElement>(null);
  const held = useRef<{ grip: Grip; x: number; y: number; rect: Rect } | null>(null);

  function start(grip: Grip) {
    return (e: PointerEvent<HTMLElement>) => {
      e.stopPropagation(); // chạm góc thì không kéo cả khung
      e.currentTarget.setPointerCapture(e.pointerId);
      held.current = { grip, x: e.clientX, y: e.clientY, rect };
    };
  }

  function move(e: PointerEvent) {
    if (!held.current || !frame.current) return;
    const { grip, x, y, rect: from } = held.current;
    const box = frame.current.getBoundingClientRect();
    setRect(drag(from, grip, (e.clientX - x) / box.width, (e.clientY - y) / box.height));
  }

  const stop = () => { held.current = null; };

  function nudge(grip: Grip) {
    return (e: KeyboardEvent) => {
      const arrow = ARROWS[e.key];
      if (!arrow) return;
      e.preventDefault();
      setRect(drag(rect, grip, ...arrow));
    };
  }

  return (
    <>
      <p>Kéo các góc để chỉ giữ lại phần bài làm.</p>
      <div className="cropper" ref={frame} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop}>
        <img src={url} alt="Ảnh đang cắt" draggable={false} />
        <div
          className="crop-area"
          style={{ left: percent(rect.x), top: percent(rect.y), width: percent(rect.w), height: percent(rect.h) }}
          onPointerDown={start("move")}
        >
          {CORNERS.map(([grip, label]) => (
            <button key={grip} type="button" className={`grip ${grip}`} aria-label={label} onPointerDown={start(grip)} onKeyDown={nudge(grip)} />
          ))}
        </div>
      </div>
      <div className="row">
        <button onClick={onCancel}>Huỷ</button>
        <button className="primary" onClick={() => onDone(rect)}>Cắt ảnh</button>
      </div>
    </>
  );
}
