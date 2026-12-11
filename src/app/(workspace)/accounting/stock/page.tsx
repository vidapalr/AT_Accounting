import { Suspense } from "react";
import Link from "next/link";
import LocationInventoryReport from "@/components/accounting/LocationInventoryReport";
import StockByGroup from "@/components/stock/StockByGroup";

type Props = {
  searchParams: Promise<{ q?: string; location?: string; availability?: string; view?: string; place?: string }>;
};

async function Content({ searchParams }: Props) {
  const { view, place, ...filters } = await searchParams;
  const groups = view === "groups";
  return (
    <>
      <p className="no-print" style={{ margin: "12px 16px 0", display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Link className={groups ? "btn-link" : "btn-link btn-link-primary"} href="/accounting/stock" aria-current={groups ? undefined : "page"}>Every item</Link>
        <Link className={groups ? "btn-link btn-link-primary" : "btn-link"} href="/accounting/stock?view=groups" aria-current={groups ? "page" : undefined}>Totals by product group</Link>
        <Link className="btn-link" href={`/accounting/products/stickers?pick=1${filters.location ? `&location=${encodeURIComponent(filters.location)}` : ""}`}>Print price stickers</Link>
      </p>
      {groups ? <StockByGroup place={place} /> : <LocationInventoryReport scope="ALL" filters={filters} />}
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
