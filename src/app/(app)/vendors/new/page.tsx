import type { VendorType } from "@prisma/client";
import { can } from "@/lib/access";
import { db } from "@/lib/db";
import { VENDOR_TYPES } from "@/lib/constants";
import { requirePageRole } from "@/lib/session";
import { HuntForm } from "@/components/vendor-form";
import { Card, Flash, PageHeader, one, type SearchParams } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function NewVendorPage({ searchParams }: { searchParams: SearchParams }) {
  const viewer = await requirePageRole("ADMIN", "MANAGER", "HUNTER");
  const sp = await searchParams;
  const [categories, hunters] = await Promise.all([
    db.category.findMany({ orderBy: { name: "asc" } }),
    can.assignHunter(viewer)
      ? db.user.findMany({ where: { isActive: true, role: { in: ["HUNTER", "ADMIN", "MANAGER"] }, NOT: { id: viewer.id ?? "-" } }, select: { id: true, name: true }, orderBy: { name: "asc" } })
      : Promise.resolve(undefined),
  ]);
  const type = VENDOR_TYPES.find((t) => t === one(sp.type)) as VendorType | undefined;
  return (
    <div>
      <PageHeader title="Add vendor" subtitle="Step 1 of 3: the basics. A researcher adds the contacts and links next, then outreach takes over." />
      <Flash error={one(sp.error)} />
      <Card><HuntForm categories={categories} hunters={hunters} defaultType={type} /></Card>
    </div>
  );
}
