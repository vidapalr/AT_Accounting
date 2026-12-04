import { initials } from "@/lib/home";

/** A staff member's photo, or their initials in a circle when there is none yet. */
export default function StaffPhoto({ id, name, photo, size = 56 }: { id: number; name: string; photo: boolean; size?: number }) {
  const round = { width: size, height: size, borderRadius: "50%", flexShrink: 0 } as const;
  if (photo) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={`/api/staff-photo/${id}`} alt={name} width={size} height={size} style={{ ...round, objectFit: "cover", border: "1px solid #e2e8f0" }} />;
  }
  return (
    <span aria-label={name} style={{ ...round, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "#e0e7ff", color: "#3730a3", fontWeight: 700, fontSize: Math.round(size * 0.36) }}>
      {initials(name)}
    </span>
  );
}
