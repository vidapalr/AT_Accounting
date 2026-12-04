import { Suspense } from "react";
import Link from "next/link";
import LocationInventoryReport from "@/components/accounting/LocationInventoryReport";

type Props = {
  searchParams: Promise<{ q?: string; location?: string; availability?: string }>;
};

async function Content({ searchParams }: Props) {
  const filters = await searchParams;
  return (
    <>
      <p className="no-print" style={{ margin: "12px 16px 0" }}>
        <Link className="btn-link" href={`/accounting/products/stickers?pick=1${filters.location ? `&location=${encodeURIComponent(filters.location)}` : ""}`}>Print price stickers</Link>
      </p>
      <LocationInventoryReport scope="ALL" filters={filters} />
    </>
  );
}

export default function StockOnHandPage(props: Props) {
  return (
    <Suspense fallback={<p>Loading stock…</p>}>
      <Content {...props} />
    </Suspense>
  );
}
