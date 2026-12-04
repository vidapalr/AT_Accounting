"use client";

import { useRef, useState } from "react";

/** One big button: pick or take a photo, and it is sent straight away. */
export default function PhotoUploadButton({ employeeId, back, label = "Change photo" }: { employeeId: number; back: string; label?: string }) {
  const form = useRef<HTMLFormElement>(null);
  const [sending, setSending] = useState(false);
  return (
    <form ref={form} action="/api/staff-photo" method="POST" encType="multipart/form-data" style={{ display: "inline" }}>
      <input type="hidden" name="employee_id" value={employeeId} />
      <input type="hidden" name="back" value={back} />
      <label className="btn-link" style={{ cursor: "pointer", fontSize: 15, padding: "10px 16px", minHeight: 44, display: "inline-flex", alignItems: "center" }}>
        {sending ? "Sending…" : label}
        <input
          type="file" name="photo" accept="image/jpeg,image/png,image/webp" style={{ display: "none" }}
          onChange={(e) => { if (e.target.files?.length) { setSending(true); form.current?.submit(); } }}
        />
      </label>
    </form>
  );
}
