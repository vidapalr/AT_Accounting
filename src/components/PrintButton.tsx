"use client";

export default function PrintButton({ label = "Print" }: { label?: string }) {
  return (
    <button type="button" className="btn-link" style={{ cursor: "pointer" }} onClick={() => window.print()}>
      {label}
    </button>
  );
}
