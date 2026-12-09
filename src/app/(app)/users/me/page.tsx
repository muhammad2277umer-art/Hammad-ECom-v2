import { changeOwnPassword } from "@/app/user-actions";
import { Card, Field, Flash, PageHeader, btnPrimary, input, one, type SearchParams } from "@/components/ui";

export default async function MyAccountPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  return (
    <div className="max-w-md">
      <PageHeader title="My password" />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />
      <Card>
        <form action={changeOwnPassword} className="space-y-3">
          <Field label="Current password"><input name="current" type="password" className={input} required autoComplete="current-password" /></Field>
          <Field label="New password (8+ characters)"><input name="password" type="password" minLength={8} className={input} required autoComplete="new-password" /></Field>
          <button className={btnPrimary}>Change password</button>
        </form>
      </Card>
    </div>
  );
}
