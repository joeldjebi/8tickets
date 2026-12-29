"use client";

import { useState } from "react";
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
    showLabel: boolean;
  }[];
  /** Réglage général, que chaque événement peut remplacer. */
  emailRequired: boolean;
}
/** Une action à la fois ; le refus du serveur s'affiche en haut. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await work();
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
const Embleme = ({ code }: { code: string }) => {
  const e = EMBLEMES[code];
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

/** Qui encaisse, et ce que voit le client : un moyen de paiement par ligne. */
export function PaymentSettings({ initial }: { initial: Settings }) {
  const [settings, setSettings] = useState(initial);
  const { busy, run, alerte } = useAction();
  const put = async (path: string, body: unknown) =>
    setSettings(await send<Settings>(`/admin/payments/${path}`, "PUT", body));
  const save = (path: string, body: unknown) => run(() => put(path, body));
  const nameOf = (code: string | null) =>
    settings.providers.find((p) => p.code === code)?.name;
  const prets = settings.providers.filter((p) => p.enabled && p.configured);
  const ouverts = settings.methods.filter((m) => m.active).length;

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
        <div className="tableau">
          <table className="moyens">
            <thead>
              <tr>
                <th>Moyen de paiement</th>
                <th>Encaissé par</th>
                <th>Nom affiché</th>
                <th>Proposé</th>
              </tr>
            </thead>
            <tbody>
              {settings.methods.map((m) => {
                const choix = prets.filter((p) => p.methods.includes(m.code));
                const auto = choix.find(
                  (p) => p.offers.find((o) => o.code === m.code)?.enabled,
                )?.name;
                return (
                  <tr key={m.code} className={m.active ? undefined : "coupe"}>
                    <td>
                      <span className="operateur">
                        <Embleme code={m.code} />
                        <b>{m.name}</b>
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
                    <td data-nom="Nom affiché">
                      <Bascule
                        on={m.showLabel}
                        nom={`Afficher le nom de ${m.name}`}
                        disabled={busy}
                        change={(on) =>
                          save(`methods/${m.code}/label`, { showLabel: on })
                        }
                      />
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
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="aide">
          Sans le nom, le client voit seulement l’emblème de l’opérateur.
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
