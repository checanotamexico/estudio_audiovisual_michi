import { redirect } from "next/navigation";

export default function LegacyApprovalPage(): never {
  redirect("/admin/aprobaciones");
}
