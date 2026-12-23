import { CLIENT_ROLES } from "@/lib/access";
import { requirePageRole } from "@/lib/session";

// Only the roles that work on this part of the app may open it.
export default async function Layout({ children }: { children: React.ReactNode }) {
  await requirePageRole(...CLIENT_ROLES);
  return children;
}
