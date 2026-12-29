import { Commission } from "@/gestion/Commission";
import {
  EmailObligatoire,
  PaymentSettings,
  type Settings,
} from "@/gestion/PaymentSettings";
import { Plafond } from "@/gestion/Plafond";
import { Reductions } from "@/gestion/Reductions";
import { Titre } from "@/gestion/ui";
import { Onglets } from "@/gestion/Vues";
import { redirect } from "next/navigation";
import { asUser, requireRole } from "@/lib/api";

const CHEMIN = "/admin/paiements";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ onglet?: string }>;
}) {
  await requireRole("super_admin");
  const [{ onglet }, settings, commission, free, promos] = await Promise.all([
    searchParams,
    asUser<Settings>("/admin/payments"),
    asUser<{ percent: number }>("/admin/commission"),
    asUser<{ max: number }>("/admin/free-tickets"),
    asUser<{ allowed: boolean }>("/admin/promos"),
  ]);
  // Ancienne adresse, gardée pour les liens déjà enregistrés.
  if (onglet === "remboursements") redirect("/admin/remboursements");
  const actif = onglet === "regles" ? onglet : "moyens";
  return (
    <>
      <Titre titre="Moyens de paiement">
        Un changement s’applique tout de suite aux prochains paiements.
      </Titre>
      <Onglets
        chemin={CHEMIN}
        actif={actif}
        liste={[
          ["moyens", "Encaissement"],
          ["regles", "Commission et client"],
        ]}
      />
      {actif === "moyens" && <PaymentSettings initial={settings!} />}
      {actif === "regles" && (
        <>
          <Commission value={commission?.percent ?? 0} />
          <Plafond value={free?.max ?? 0} />
          <Reductions value={promos?.allowed ?? true} />
          <EmailObligatoire initial={settings!.emailRequired} />
        </>
      )}
    </>
  );
}
