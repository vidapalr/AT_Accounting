"use client";

import { useEffect, useRef, useState } from "react";

/** Draw a signature with a finger or mouse, or choose a picture of it; the result goes in a hidden field as a data URL. */
export default function SignaturePad({ name }: { name: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [data, setData] = useState("");
  const drawing = useRef(false);

  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext("2d")!;
    ctx.lineWidth = 2.4; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#0b1f4d";
    const at = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height)]; };
    const down = (e: PointerEvent) => { drawing.current = true; c.setPointerCapture(e.pointerId); const [x, y] = at(e); ctx.beginPath(); ctx.moveTo(x, y); };
    const move = (e: PointerEvent) => { if (!drawing.current) return; const [x, y] = at(e); ctx.lineTo(x, y); ctx.stroke(); };
    const up = () => { if (!drawing.current) return; drawing.current = false; setData(c.toDataURL("image/png")); };
    c.addEventListener("pointerdown", down); c.addEventListener("pointermove", move); c.addEventListener("pointerup", up); c.addEventListener("pointerleave", up);
    return () => { c.removeEventListener("pointerdown", down); c.removeEventListener("pointermove", move); c.removeEventListener("pointerup", up); c.removeEventListener("pointerleave", up); };
  }, []);

  const clear = () => { const c = canvas.current!; c.getContext("2d")!.clearRect(0, 0, c.width, c.height); setData(""); };
  const pick = (f: File | undefined) => {
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const c = canvas.current!; const ctx = c.getContext("2d")!;
        ctx.clearRect(0, 0, c.width, c.height);
        const s = Math.min(c.width / img.width, c.height / img.height);
        ctx.drawImage(img, (c.width - img.width * s) / 2, (c.height - img.height * s) / 2, img.width * s, img.height * s);
        setData(c.toDataURL("image/png"));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(f);
  };

  return (
    <div style={{ display: "grid", gap: 8, maxWidth: 520 }}>
      <canvas ref={canvas} width={1000} height={300} aria-label="Draw your signature here"
        style={{ width: "100%", height: 160, border: "1px dashed #94a3b8", borderRadius: 10, background: "#fff", touchAction: "none", cursor: "crosshair" }} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn-link" onClick={clear}>Clear</button>
        <label className="btn-link" style={{ cursor: "pointer" }}>
          Or choose a picture of it
          <input type="file" accept="image/png,image/jpeg" style={{ display: "none" }} onChange={(e) => pick(e.target.files?.[0])} />
        </label>
      </div>
      <input type="hidden" name={name} value={data} />
    </div>
  );
}
