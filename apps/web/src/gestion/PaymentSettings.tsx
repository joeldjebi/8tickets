"use client";

import { useRouter } from "next/navigation";
import { Fragment, useState } from "react";
import { reason, send } from "./client";
import { Icon } from "./ico";

export interface Settings {
  providers: {
    code: string;
    name: string;
    methods: string[];
    test: boolean;
    configured: boolean;
    enabled: boolean;
    offers: { code: string; name: string; enabled: boolean; active: boolean }[];
  }[];
  methods: {
    code: string;
    name: string;
    enabled: boolean;
    provider: string | null;
    active: string | null;
    originalName: string;
    logoFile: string | null;
  }[];
  /** Logo et nom, ou logos seuls : le même choix pour tous. */
  showLabel: boolean;
  /** Réglage général, que chaque événement peut remplacer. */
  emailRequired: boolean;
}
/** Une action à la fois ; le refus du serveur s'affiche en haut. */
function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await work();
      router.refresh();
    } catch (e) {
      setError(reason(e));
    } finally {
      setBusy(false);
    }
  }
  return {
    busy,
    run,
    alerte: (
      <p className="erreur" role="alert">
        {error}
      </p>
    ),
  };
}

const Bascule = ({
  on,
  nom,
  texte,
  ...reste
}: {
  on: boolean;
  nom: string;
  texte?: string;
  disabled: boolean;
  change: (on: boolean) => void;
}) => (
  <label className="bascule">
    <input
      type="checkbox"
      role="switch"
      aria-label={nom}
      checked={on}
      disabled={reste.disabled}
      onChange={(e) => reste.change(e.target.checked)}
    />
    {texte && <span>{texte}</span>}
  </label>
);

/** Les mêmes couleurs que sur la page de paiement. */
const EMBLEMES: Record<string, [string, string, string]> = {
  orange: ["#FF7900", "#fff", "OM"],
  mtn: ["#FFCC00", "#000", "MTN"],
  moov: ["#0A6EBD", "#fff", "Moov"],
  wave: ["#1DC8FF", "#0B2A3A", "Wave"],
};
const Embleme = ({
  code,
  logoFile,
}: {
  code: string;
  logoFile: string | null;
}) => {
  const e = EMBLEMES[code];
  if (logoFile) {
    const src = `/api/payments/logos/${logoFile}`;
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="embleme" src={src} alt="" />;
  }
  return (
    <i
      className="embleme"
      aria-hidden="true"
      style={e && { background: e[0], color: e[1] }}
    >
      {e ? e[2] : <Icon name="paiements" />}
    </i>
  );
};

/** Le nom et le logo montrés au client. L'encaissement n'en dépend pas. */
function Apparence({
  m,
  busy,
  nommer,
  image,
  origine,
  fermer,
}: {
  m: Settings["methods"][number];
  busy: boolean;
  nommer: (name: string) => void;
  image: (file: File) => void;
  origine: () => void;
  fermer: () => void;
}) {
  const [nom, setNom] = useState(m.name);
  return (
    <form
      className="demande apparence"
      onSubmit={(e) => {
        e.preventDefault();
        nommer(nom);
      }}
    >
      <div>
        <Embleme code={m.code} logoFile={m.logoFile} />
        <label className="btn cl">
          {m.logoFile ? "Changer le logo" : "Envoyer un logo"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) image(file);
            }}
          />
        </label>
        {m.logoFile && (
          <button
            type="button"
            className="plus"
            disabled={busy}
            onClick={origine}
          >
            Remettre le logo d’origine
          </button>
        )}
      </div>
      <p className="aide">
        PNG de préférence, sur fond transparent. Le logo change dès l’envoi.
      </p>
      <label>
        Nom affiché
        <input
          value={nom}
          maxLength={24}
          placeholder={m.originalName}
          onChange={(e) => setNom(e.target.value)}
        />
        <small>Laissez vide pour remettre « {m.originalName} ».</small>
      </label>
      <div>
        <button className="btn" disabled={busy || nom.trim() === m.name}>
          Enregistrer le nom
        </button>
        <button type="button" className="plus" onClick={fermer}>
          Fermer
        </button>
      </div>
    </form>
  );
}

/** Qui encaisse, et ce que voit le client : un moyen de paiement par ligne. */
export function PaymentSettings({ initial }: { initial: Settings }) {
  const [settings, setSettings] = useState(initial);
  const [ouvert, setOuvert] = useState<string | null>(null);
  const { busy, run, alerte } = useAction();
  const put = async (path: string, body: unknown) =>
    setSettings(await send<Settings>(`/admin/payments/${path}`, "PUT", body));
  const save = (path: string, body: unknown) => run(() => put(path, body));
  const nameOf = (code: string | null) =>
    settings.providers.find((p) => p.code === code)?.name;
  const prets = settings.providers.filter((p) => p.enabled && p.configured);
  const ouverts = settings.methods.filter((m) => m.active).length;

  const deplacer = (i: number, vers: number) => {
    const codes = settings.methods.map((m) => m.code);
    codes.splice(vers, 0, ...codes.splice(i, 1));
    return save("order", { codes });
  };
  const visibles = settings.methods.filter((m) => m.active);

  /** Choisir un prestataire qui avait coupé ce moyen le rétablit chez lui. */
  const confier = (m: Settings["methods"][number], provider: string | null) =>
    run(async () => {
      const offre = prets
        .find((p) => p.code === provider)
        ?.offers.find((o) => o.code === m.code);
      if (offre && !offre.enabled)
        await put(`providers/${provider}/methods/${m.code}`, { enabled: true });
      await put(`methods/${m.code}`, { enabled: m.enabled, provider });
    });

  return (
    <>
      {alerte}
      <section className="carte bloc" id="operateurs">
        <div className="tete">
          <h2>
            Ce que voit le client{" "}
            <small>
              {ouverts > 1
                ? `${ouverts} moyens proposés`
                : ouverts
                  ? "1 moyen proposé"
                  : "Aucun moyen : la vente est impossible"}
            </small>
          </h2>
        </div>
        <div className="montre">
          <div className="mesures">
            <b>Sur la page de paiement</b>
            <div>
              {[true, false].map((avec) => (
                <button
                  key={String(avec)}
                  type="button"
                  aria-pressed={settings.showLabel === avec}
                  disabled={busy}
                  onClick={() => save("display", { showLabel: avec })}
                >
                  {avec ? "Logo et nom" : "Logos seuls"}
                </button>
              ))}
            </div>
          </div>
          {visibles.length > 0 && (
            <ul
              className={settings.showLabel ? undefined : "logos"}
              aria-label="Aperçu de la page de paiement"
            >
              {visibles.map((m) => (
                <li key={m.code}>
                  <Embleme code={m.code} logoFile={m.logoFile} />
                  <span className={settings.showLabel ? undefined : "vh"}>
                    {m.name}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="tableau">
          <table className="moyens">
            <thead>
              <tr>
                <th>Moyen de paiement</th>
                <th>Encaissé par</th>
                <th>Ordre</th>
                <th>Proposé</th>
              </tr>
            </thead>
            <tbody>
              {settings.methods.map((m, i) => {
                const choix = prets.filter((p) => p.methods.includes(m.code));
                const auto = choix.find(
                  (p) => p.offers.find((o) => o.code === m.code)?.enabled,
                )?.name;
                return (
                  <Fragment key={m.code}>
                    <tr className={m.active ? undefined : "coupe"}>
                      <td>
                        <span className="operateur">
                          <Embleme code={m.code} logoFile={m.logoFile} />
                          <b>{m.name}</b>
                          <button
                            type="button"
                            className="plus"
                            aria-expanded={ouvert === m.code}
                            aria-label={`Changer le nom ou le logo de ${m.name}`}
                            onClick={() =>
                              setOuvert(ouvert === m.code ? null : m.code)
                            }
                          >
                            Modifier
                          </button>
                        </span>
                      </td>
                      <td data-nom="Encaissé par">
                        {choix.length > 1 ||
                        (m.provider &&
                          !choix.some((p) => p.code === m.provider)) ? (
                          <select
                            aria-label={`Prestataire qui encaisse ${m.name}`}
                            value={m.provider ?? ""}
                            disabled={busy}
                            onChange={(e) => confier(m, e.target.value || null)}
                          >
                            <option value="">
                              Automatique{auto ? ` (${auto})` : ""}
                            </option>
                            {m.provider &&
                              !choix.some((p) => p.code === m.provider) && (
                                <option value={m.provider}>
                                  {nameOf(m.provider) ?? m.provider}{" "}
                                  (indisponible)
                                </option>
                              )}
                            {choix.map((p) => (
                              <option key={p.code} value={p.code}>
                                {p.name}
                                {p.test ? " (test)" : ""}
                              </option>
                            ))}
                          </select>
                        ) : (
                          (auto ?? "Personne")
                        )}
                        {m.enabled && !m.active && (
                          <small className="manque">
                            Aucun prestataire ne l’encaisse : il est caché.
                          </small>
                        )}
                      </td>
                      <td data-nom="Ordre">
                        <span className="outils">
                          <button
                            type="button"
                            aria-label={`Monter ${m.name}`}
                            disabled={busy || i === 0}
                            onClick={() => deplacer(i, i - 1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            aria-label={`Descendre ${m.name}`}
                            disabled={busy || i === settings.methods.length - 1}
                            onClick={() => deplacer(i, i + 1)}
                          >
                            ↓
                          </button>
                        </span>
                      </td>
                      <td data-nom="Proposé">
                        <Bascule
                          on={m.enabled}
                          nom={`Proposer ${m.name}`}
                          disabled={busy}
                          change={(on) =>
                            save(`methods/${m.code}`, {
                              enabled: on,
                              provider: m.provider,
                            })
                          }
                        />
                      </td>
                    </tr>
                    {ouvert === m.code && (
                      <tr className="edite">
                        <td colSpan={4}>
                          <Apparence
                            key={m.name}
                            m={m}
                            busy={busy}
                            nommer={(name) =>
                              save(`methods/${m.code}/name`, { name })
                            }
                            image={(file) =>
                              run(async () => {
                                const form = new FormData();
                                form.append("logo", file);
                                setSettings(
                                  await send<Settings>(
                                    `/admin/payments/methods/${m.code}/logo`,
                                    "POST",
                                    form,
                                  ),
                                );
                              })
                            }
                            origine={() =>
                              run(async () =>
                                setSettings(
                                  await send<Settings>(
                                    `/admin/payments/methods/${m.code}/logo`,
                                    "DELETE",
                                  ),
                                ),
                              )
                            }
                            fermer={() => setOuvert(null)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="aide">
          Le nom et le logo ne changent que l’affichage : l’argent passe
          toujours par le même opérateur.
        </p>
      </section>

      <section className="carte bloc" id="prestataires">
        <div className="tete">
          <h2>
            Prestataires <small>Les services qui encaissent pour vous</small>
          </h2>
        </div>
        <div className="prestataires">
          {settings.providers.map((p) => (
            <article key={p.code}>
              <header>
                <div>
                  <h3>{p.name}</h3>
                  <span
                    className={`etat ${!p.configured ? "rejected" : p.test ? "submitted" : "published"}`}
                  >
                    {!p.configured
                      ? "Clés manquantes sur le serveur"
                      : p.test
                        ? "Test, aucun argent réel"
                        : "Réel, les clients sont débités"}
                  </span>
                </div>
                <Bascule
                  on={p.enabled}
                  nom={`Utiliser ${p.name}`}
                  texte={p.enabled ? "Actif" : "Inactif"}
                  disabled={busy}
                  change={(on) => save(`providers/${p.code}`, { enabled: on })}
                />
              </header>
              <p>
                Moyens qu’il peut encaisser. Touchez-en un pour le couper ou le
                rétablir.
              </p>
              <div className="offres">
                {p.offers.map((o) => (
                  <button
                    key={o.code}
                    type="button"
                    aria-pressed={o.enabled}
                    disabled={busy || !p.enabled}
                    onClick={() =>
                      save(`providers/${p.code}/methods/${o.code}`, {
                        enabled: !o.enabled,
                      })
                    }
                  >
                    <Icon name={o.enabled ? "valide" : "fermer"} />
                    {o.name}
                  </button>
                ))}
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}

export function EmailObligatoire({ initial }: { initial: boolean }) {
  const [required, setRequired] = useState(initial);
  const { busy, run, alerte } = useAction();
  return (
    <section className="reglages" id="coordonnees">
      <header>
        <h2>Coordonnées du client</h2>
        <p>Ce qu’il doit donner pour acheter.</p>
      </header>
      <div>
        <div className="reglage">
          <div>
            <b>Adresse e-mail</b>
            <span>
              {required
                ? "Demandée à chaque achat. Le client y reçoit ses billets et peut les retrouver."
                : "Facultative. Sans elle, un client qui perd ses billets ne peut pas les retrouver seul. Elle reste demandée pour les billets renforcés."}{" "}
              La page de chaque événement permet de faire une exception.
            </span>
          </div>
          <Bascule
            on={required}
            nom="Adresse e-mail obligatoire"
            texte={required ? "Obligatoire" : "Facultative"}
            disabled={busy}
            change={(on) =>
              run(async () =>
                setRequired(
                  (
                    await send<Settings>("/admin/payments/email", "PUT", {
                      required: on,
                    })
                  ).emailRequired,
                ),
              )
            }
          />
        </div>
        {alerte}
      </div>
    </section>
  );
}
