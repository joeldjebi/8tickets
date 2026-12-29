# 8Tickets

Billetterie en ligne pour la Côte d'Ivoire.

- `apps/web` : site public et écrans de gestion (Next.js), http://localhost:3100
- `apps/api` : API (NestJS), http://localhost:4100/api
- PostgreSQL dans Docker, port 5470
- `maquettes/c3` : maquette validée. `apps/web/src/site` en reprend le code (`site.css`, `engine.js`, `hall.js`).

## Première installation

```sh
yarn install
cp apps/api/.env.example apps/api/.env   # puis remplir les deux mots de passe SEED_…
yarn db:up
yarn db:migrate
yarn db:seed     # comptes et événements de démonstration
```

## Au quotidien

```sh
yarn db:up
yarn dev         # site et API, avec rechargement automatique
yarn test        # tests de l'API, sur une base séparée recréée à chaque fois
yarn build
```

Après un changement de `apps/api/src/db/schema.ts` : `yarn workspace api db:generate`, puis `yarn db:migrate`.

## Adresses

- `/` : site public
- `/inscription`, `/connexion`, `/organisateur` : espace organisateur. Le bouton « Organisateur » du menu y mène (« Mon espace » une fois connecté) ; il disparaît pendant le choix des places et le paiement
- `/admin` : espace de 8Tickets. Le super admin voit tout ; les comptes `admin` sont son équipe (voir « Équipe et rôles »).
- `/commande/<jeton>` : paiement puis billets d'un acheteur

Le super admin a sa propre structure (« 8Tickets ») : il crée ses événements et les publie sans validation. Ceux des organisateurs passent toujours par lui ou par un `admin`.

Les identifiants de démonstration sont dans `apps/api/.env`.

## Places et paiement

- Une place choisie est retenue 10 minutes (prolongées quand le paiement commence, 30 minutes au plus). La base de données interdit deux acheteurs pour la même place.
- Le statut annoncé par le prestataire n'est jamais cru : l'API revérifie chaque transaction chez lui.
- `/admin/paiements` (super admin), encaissement (moyens proposés, prestataire de chacun), commission et e-mail obligatoire. Les remboursements ont leur page.
- FineoPay : remplir `FINEOPAY_BUSINESS_CODE`, `FINEOPAY_API_KEY` et `FINEOPAY_CALLBACK_TOKEN` dans `apps/api/.env`, puis relancer l'API. `api.fineopay.com` débite réellement ; le bac à sable est `https://dev.fineopay.com/api/v1/business/dev`.
- `FINEOPAY_CALLBACK_TOKEN` est un secret au choix (`openssl rand -hex 32`) qui signe l'adresse de notification.
- Simulateur : `PAYMENT_SIMULATOR=true`, jamais disponible avec `NODE_ENV=production`.

Ajouter un prestataire : écrire une classe qui suit `apps/api/src/payments/provider.ts`, puis l'ajouter à la liste de `payments.module.ts`.

Billets standard : PDF, Apple Wallet et Google Wallet (`apps/api/src/tickets`). Les réglages `APPLE_…` et `GOOGLE_…` actuels sont ceux d'un compte de test (My Signal). Sans eux, les boutons disparaissent et le PDF reste.

La foule du hero est un décor.

Après « À l'affiche », `apps/web/src/site/entree.js` poursuit le récit : la foule devant le stade, le scan du billet, les portes, le stade plein. C'est aussi un décor (stade et QR code fictifs) ; le vrai contrôle est décrit ci-dessous. Puis `telecharger.js` présente l'app. Adresses des magasins à remplir dans `apps/web/src/textes/app.ts` dès que l'app est publiée : vides, les boutons disent « Bientôt ».

## Annulation et remboursements

- Le super admin annule un événement en ligne dans sa fiche avec « Annuler l'événement » (`POST /api/admin/events/:id/cancel`, une raison obligatoire). C'est définitif, et refusé dès qu'une personne est entrée.
- La vente s'arrête, les billets sont refusés aux portes, les places retenues sont libérées et chaque paiement passe en « à rembourser », frais de service compris. 8Tickets ne garde aucune commission. Un paiement qui arrive après l'annulation est aussi à rembourser.
- Acheteurs et amis sont prévenus par e-mail et par notification, une seule fois. La fiche dit combien n'ont pu être prévenus.
- Le site ne rend pas l'argent lui-même : on rembourse chez le prestataire, puis on le marque dans `/admin/remboursements` (par lot, avec une référence). Le client voit l'état sur sa page de commande.

## Reversements aux organisateurs

- Dû à un organisateur : prix des billets payés, moins la commission figée à l'achat, moins ce qui est déjà versé. Les frais de service restent à 8Tickets. « À verser maintenant » ne compte que les événements terminés ; verser avant est une avance.
- `/admin/reversements` note un versement déjà fait (montant, moyen, référence, date). L'organisateur reçoit un e-mail et trouve son reçu PDF dans `/organisateur/reversements`. Une erreur s'annule avec une raison : le reçu reste, barré. Un trop versé se déduit des autres événements de la même structure.

## Équipe et rôles

- Chacun son compte, par invitation e-mail (lien valable 7 jours). Responsable : tout. Assistant : événements, places, portes, agents, mais aucun montant de vente. Comptable : lit les ventes, acheteurs et reversements, ne change rien.
- Chez 8Tickets, l'assistant valide les événements, le comptable enregistre reversements et remboursements. Annuler un événement ou corriger un versement reste au super admin.
- Dans l'API, une route d'organisateur est réservée au responsable, sauf `@Access('assistant')` ou `@Access('accountant')`. `money.interceptor.ts` retire les montants des réponses faites aux assistants : tout nouveau champ d'argent doit finir par `Xof` ou `Bp`.
- Mot de passe oublié : `/mot-de-passe`, code à 6 chiffres valable 15 minutes. Le changer déconnecte les autres appareils.

## Historique

`/admin/historique` et `/organisateur/historique` : qui a changé quoi, avant et après (prix, portes, commission, paiements, équipe…). Toute nouvelle action de gestion doit passer par `AuditService`. L'organisateur voit « 8Tickets » à la place du nom de nos employés.

## Coordonnées des spectateurs

Un organisateur ne voit jamais en entier le nom, le numéro ou l'e-mail d'un spectateur : ventes, acheteurs, invités et fichiers passent par `discreet` (`apps/api/src/passes/masked.ts`), côté serveur. Sa recherche ne trouve qu'un numéro ou une adresse complète. Le super admin voit tout. Toute nouvelle liste montrée à un organisateur doit faire pareil.

## Commission

Le super admin règle un taux par défaut (`/admin/paiements`), un taux par organisateur (sa fiche, « Commission ») et un taux par événement (« Commission et plafond »). Le plus précis l'emporte : événement, sinon organisateur, sinon défaut (`ratesOf`). Le taux est figé sur chaque commande.

## Contrôle à l'entrée

- Fiche d'un événement publié, « Ajouter les agents » : un accès par agent ou par porte. C'est un lien secret (`/controle/<jeton>`), sans compte, que l'on peut retirer à tout moment.
- Les entrées comptent de 6 h avant l'ouverture des portes à 24 h après le début. En dehors, le scan est un essai : rien n'est enregistré.
- Un billet n'ouvre qu'une fois : index unique sur `checkins`. Le téléphone choisit le numéro du scan, un renvoi ne compte donc pas deux fois.
- Sans réseau, le téléphone décide avec sa liste (des empreintes, jamais les codes) et envoie ses scans au retour. Limite : deux portes coupées en même temps peuvent laisser entrer le même billet, c'est signalé après coup.
- L'acheteur montre son billet en plein écran sur `/billet/<commande>` (bouton « Présenter à l'entrée »), aussi hors connexion une fois ouvert.
- La caméra exige https (ou `localhost`). `public/hors-ligne.js` garde les pages `/controle/` et `/billet/` sur le téléphone.

### Partenaires de scan

Une structure qui a déjà son système de scan l'utilise avec une seule API (`apps/api/src/partners`), documentée pour elle sur `/partenaires` : `POST /api/partenaires/scan`, en-tête `Authorization: Bearer <clé>`, corps `{ "code": "…" }`. Les règles sont celles de nos agents (`GateService.partnerScan`) et ses entrées sont dans le suivi en direct.

- Le super admin crée la structure dans `/admin/partenaires`, choisit ses événements, et peut changer ou couper sa clé.
- L'e-mail ne contient qu'un lien, valable 48 h. La clé n'apparaît qu'après un clic.
- En base, la clé est une empreinte (pour la reconnaître) et un texte chiffré avec `PARTNER_KEY_SECRET` (pour la réafficher contre le mot de passe du super admin). Ce secret est créé par le script de déploiement. S'il est perdu, le scan continue ; il faut changer les clés pour les revoir.
- Les codes `TEST-…` ne répondent qu'avec `"essai": true`, qui n'enregistre rien.
- Limite : sans Internet, l'app du partenaire ne peut pas décider.

## Billets renforcés

Réglage général dans `/admin/securite` (renforcé par défaut, QR code visible 6 h avant l'ouverture des portes), que chaque événement peut remplacer. Un événement qui avait déjà des ventes est resté « Standard » : ses PDF restent valables.

Quand le type de billets d'un événement change, les clients reçoivent un e-mail environ 5 minutes après (`ticket-mail.service.ts`), sauf si le réglage est revenu comme avant entre-temps.

- La clé privée (P-256) naît sur le téléphone de l'acheteur et n'en sort pas : puce sécurisée dans l'app, clé non exportable du navigateur sur le site. Le serveur ne garde que la clé publique (`apps/api/src/passes`).
- Le QR code contient la référence du billet, une tranche de 15 secondes et leur signature. La porte le vérifie sans réseau (`seal.ts` et `apps/web/src/porte/controle.ts`), et l'accepte de 10 s avant à 45 s après.
- Changer de téléphone demande un code envoyé à l'e-mail de l'achat. Envoyer un billet à un ami l'éteint chez l'acheteur ; il peut le reprendre tant que l'ami ne l'a pas ouvert.
- Agents : code à 6 chiffres, un seul téléphone par accès (« Libérer » pour en changer), alerte si trop de refus, annulation d'un scan réservée aux responsables, guichet pour les personnes sans téléphone.
- L'app bloque les captures sur Android. Sur iPhone, Apple ne le permet pas : le QR code disparaît seulement quand l'écran est filmé.
- Après le paiement dans l'app, le prestataire renvoie vers `/retour-app/…`, qui rouvre l'app avec `huittickets://retour`. Ce lien ne prouve rien : l'app redemande l'état de la commande.
- Limites : un appel vidéo en direct peut encore montrer un QR code valable ; deux portes sans réseau peuvent accepter le même billet, c'est signalé après coup.

## Entrées en direct et avis

- « Entrées en direct », sur la fiche d'un événement en ligne : entrées et refus porte par porte, relus toutes les 5 secondes. Aucun montant n'y passe (`apps/api/src/live`).
- Avis (`apps/api/src/reviews`) : de 4 h après le début à 60 jours. Si des billets ont été scannés, seuls ceux qui ont servi donnent un avis. Demande envoyée une fois, dès le lendemain, entre 9 h et 20 h. L'organisateur ne voit pas qui a écrit ; le super admin peut masquer un avis.

## Notifications de l'app

L'app donne l'adresse Firebase du téléphone pour chaque commande (`POST /api/orders/:token/push`). Chaque minute, `apps/api/src/push` prévient les acheteurs : billets prêts, QR code arrivé, date ou lieu changés. Chaque message part une fois ; si Firebase ne répond pas, il est repris au passage suivant.

Le super admin peut déplacer un événement en ligne (« Reporter ou changer de lieu », `POST /api/admin/events/:id/move`) : les billets vendus restent valables et les acheteurs qui ont l'app sont prévenus. Avec des places numérotées, seule la date change. Refusé dès qu'une personne est entrée.

- Il faut la clé du compte de service du projet Firebase `tickets-709a2`, dans `STORAGE_DIR/app/push/firebase.json` (ou `FIREBASE_SERVICE_ACCOUNT_PATH`). C'est un secret : jamais dans Git. Sans elle, l'API marche et n'envoie rien.

## Messages du super admin

`/admin/messages` (code : `apps/api/src/messages`, `apps/web/src/gestion/Messages.tsx`) : notifications aux personnes qui ont l'app, e-mails aux organisateurs. Jusqu'à 20 messages à la fois, envoyés tout de suite ou à une date (heure d'Abidjan, un an au plus).

- « Information » va aux téléphones qui ont un billet à venir : message pratique, jamais de publicité. « Nouveautés » va seulement aux téléphones qui ont activé « Recevoir les nouveautés » dans « Mes billets » (coupé au départ, table `news_devices`). Ne pas mélanger les deux : c'est ce que promettent la page Confidentialité et les fiches des stores.
- L'API regarde toutes les 30 secondes ce qui doit partir. Tout est en base : après un redémarrage, l'envoi reprend. La liste des destinataires est figée au départ, puis effacée à la fin ; seuls les totaux restent.
- Un destinataire est réservé avant l'envoi. S'il y a coupure au mauvais moment, il est compté en échec plutôt que servi deux fois. Trois essais si Firebase ou le serveur d'e-mail ne répond pas.
- Un message en retard de plus de 6 heures (serveur arrêté) ne part pas : il passe en échec.
- E-mails : un par organisateur, cinq à la fois. L'hébergeur peut limiter le nombre d'e-mails par heure.

### Salles

- Le super admin gère le catalogue dans « Salles » : nom, commune, plan (blocs assis rang par rang, zones debout). Les deux types de places peuvent se mélanger. 10 000 places maximum.
- L'organisateur choisit une salle, crée ses catégories (nom, prix, couleur, 8 au plus) et les pose sur le plan, par bloc ou rang par rang : dans un même bloc, le rang 1 peut être VIP, le rang 2 premium et le reste grand public. Ce qui n'a pas de catégorie n'est pas en vente.
- Portes d'un événement (`events.portes`, vide : celles de la salle) : l'organisateur ajoute, renomme et déplace les entrées et sorties, et dit quelles catégories y passent (`pour`). Modifiables après la mise en ligne, avec « Choisir les portes ».
- « Entrée …, sortie … » sur les billets (site, app, PDF, Wallet, e-mails) : `entranceOf` prend la porte réservée à la catégorie, sinon celle dont le nom cite le secteur, le bloc ou la catégorie, sinon les portes de l'événement ouvertes à tous (deux au plus). Rien n'est écrit si on ne sait pas.
- Billets papier (`events.paper`) : l'organisateur garde des places qu'il vend lui-même. Elles apparaissent prises sur le site et ne comptent plus dans la jauge. Une place vendue en ligne ne peut pas passer au papier, et chaque catégorie garde au moins une place en ligne. Ces places peuvent recevoir un QR code : voir « Vendre plus ».
- Réductions (`apps/api/src/sell/promos.ts`) : un code promo retire un pourcentage, un montant par place, ou offre une place pour une achetée dans la même catégorie. Le super admin les permet ou non, en général (`settings.promos`) ou par événement (`events.promosAllowed`) ; interdites, les codes déjà donnés ne marchent plus.
- Le super admin agit sur tous les événements en ligne : partage, invitations, billets papier, arrêt d'un code promo (`scopeOf` dans `sell.service.ts`). Il ne crée pas de code chez un autre. Ses gestes sont notés dans l'historique de l'organisateur.
- « Spectateurs » (super admin) : une ligne par billet, avec qui le porte et s'il est entré. « App mobile » : installations par jour (`app_installs`), un simple compte envoyé par l'app à sa première ouverture, sans identifiant.
- À la une : plusieurs événements possibles ; l'app en montre un, tiré au hasard à chaque lecture de l'agenda.
- Création d'un événement (`apps/web/src/gestion/EventForm.tsx`) en cinq étapes : l'événement, le lieu, les prix, l'affiche, vérifier. Tous les champs restent dans la page, les étapes cachées gardent ce qui est écrit. Le brouillon s'enregistre à partir de la fin de l'étape 3, et un brouillon rouvert reprend à l'affiche ou à la vérification.
- Fiche d'un événement en ligne (`apps/web/src/gestion/Taches.tsx`), pensée pour des personnes peu habituées à l'informatique : une phrase dit où il en est et conseille une seule étape, puis chaque chose à faire est une case qui ouvre sa propre page (`?onglet=…`). Une nouvelle fonction s'ajoute dans `rayons`, avec un verbe et une phrase simple.
- Vendre plus (`apps/api/src/sell/`, cases « Partager », « Faire une réduction », « Inviter gratuitement » et « Vendre sur papier » de la fiche) :
  - Codes promo : la remise baisse le prix des places, la commission se calcule sur le prix payé, figé sur la commande. Les usages se comptent sous verrou : une limite tient même en cas d'achats simultanés.
  - Invitations gratuites : de vraies places, à 0 F, sans frais ni commission, envoyées par e-mail.
  - Billets papier avec QR code : seulement sur les places gardées (`events.paper`), par lots, en PDF. Un QR n'entre qu'une fois ; un billet perdu ou volé se bloque par son numéro. Pour un événement à billets renforcés, un QR fixe n'est accepté que s'il vient d'un lot imprimé.
  - Billets sans commission : invitations et billets papier imprimés comptent ensemble dans un plafond, 100 par événement par défaut. Le super admin change le plafond général dans `/admin/paiements` (« Commission et client »), ou celui d'un événement avec « Commission et plafond ». Un billet annulé rend sa part. Les places seulement gardées pour le papier, sans QR code imprimé, ne comptent pas.
  - Liens de suivi (`?de=code`) : visites, places et argent par lien. Le dernier lien compte, pendant 7 jours.
  - Liste d'attente : un seul message quand des places reviennent, aucune place n'est réservée.
  - « Ajouter des dates » copie un événement en brouillons, sans codes, liens ni billets.
- Un événement ne peut pas être publié tant que le plan de sa salle n'est pas marqué « vérifié ».
- Chaque événement garde une copie du plan : modifier une salle ne touche pas aux ventes en cours.
- Pour deux dispositions d'une même salle, créez deux fiches (par exemple « sport » et « concert ») et reliez-les avec « Même bâtiment qu'une autre fiche » : l'alerte « Même salle, même jour » vaut alors pour les deux.
- Nouvelle salle : le super admin choisit un type (`apps/web/src/gestion/types-salles.ts`), une première disposition s'affiche, puis il l'ajuste sur le plan : glisser les blocs et la scène, tourner, tirer les « + » pour ajouter ou enlever des sièges et des rangs, dupliquer, supprimer, annuler. « Les deux côtés pareils » répète le geste en face. Le terrain des palais des sports ne bouge pas.
- Les blocs déplacés portent leur position (`pos` dans le plan : milieu du premier rang, scène ou terrain à l'origine). Tous les blocs d'un plan en ont une, ou aucun. Un plan sans `pos` est placé automatiquement ; il reste tel quel tant qu'on ne le modifie pas. Un plan dont des blocs se touchent ne peut pas être marqué « vérifié » depuis l'éditeur.
- « Nom et sièges un par un » renomme un bloc et retire ou remet des sièges. Un siège retiré (`sans` dans le plan) laisse un vide : les autres gardent leur numéro.
- « Masquer la salle » la retire du choix des organisateurs sans l'effacer (onglet « Masquées » pour la remettre). Refusé si un événement à venir l'utilise.
- Les événements de démonstration (`apps/api/src/db/demo.ts`) utilisent les salles ci-dessous.
- `apps/api/seed/anoumabo.json` est un plan **provisoire** : la forme (scène ronde, gradins en demi-cercle, voile, lagune) suit une photo de la salle, les totaux (2 750 assises, 1 250 debout) viennent de la presse. Le nombre de blocs, de rangs et de sièges, et la place du public debout, restent une hypothèse.
- `apps/api/seed/parc-expositions.json` (Port-Bouët, 5 000 places assises) est aussi **provisoire** : les blocs A à H sont comptés sur une photo, I à M en partie, et N à W, hors de l'image, complètent le total annoncé par la presse.
- `apps/api/seed/palais-des-sports.json` (Treichville, 3 500 places) est **provisoire** : le total et les 1 100 sièges des deux grandes tribunes (A à E, J à O) viennent de la presse, les gradins démontables (F à I, P à S) sont estimés sur une photo, les bancs du haut (T à AI) complètent le total. Aucun plan officiel n'a été trouvé.
- `apps/api/seed/palais-des-sports-concert.json` : la même salle, scène à un bout, à la place des gradins démontables F à I. Les blocs E, J et T à AA, derrière ou à côté de la scène, sont retirés ; les autres gardent leur lettre. 2 216 assises et une fosse de 1 000 personnes, nombre **à fixer avec la salle** (sécurité).
- `apps/api/seed/palais-des-congres.json` (Sofitel Abidjan Hôtel Ivoire, Cocody, 1 988 places) suit le **plan numéroté de la salle** : 8 blocs (A à H) partagés en secteurs First, Business, Premium, Eco, et les deux entrées indiquées. Le plan ne montre pas les sorties.
- Dans un plan, un bloc peut porter un secteur (`C Business`), des numéros qui continuent d'un rang à l'autre (`suite`), le numéro 1 de l'autre côté (`inverse`) et un décalage par rang (`dec`).
- Portes (`portes`) : entrée, sortie ou les deux, avec un nom facultatif. Bouton « + Porte » dans l'éditeur, 20 au maximum. Corrigées sur une salle, elles le sont aussi sur ses événements à venir si les places sont identiques. Celles des quatre premières salles sont **supposées**, d'après les photos.
- Les rangs d'une salle sont en arc autour de la scène, ou droits. Sept décors : scène face au public, ronde, ronde devant la lagune, large sous une voûte, terrain au centre avec public tout autour (`arene`), la même avec la scène à un bout (`concert`), palais des congrès avec coupole ocre et rideau doré (`dome`).
- Public tout autour : chaque rangée indique son côté du terrain et sa forme (tribune droite, ou gradin en arc au-dessus). L'écran suspendu qui porte l'affiche est un décor.
- Sièges, d'après photos : fauteuils à côtés de bois quand la scène est « Large, sous une voûte » (Parc des Expositions), coques en plastique ailleurs. Sur le plan, ils ont la couleur de leur catégorie ; depuis une place, leur vraie couleur. Une place prise montre une personne assise, une place choisie quelqu'un qui s'installe.
- Photo de repère, à côté du plan : une par fiche, 10 Mo au maximum, rangée dans `STORAGE_DIR/halls` et lisible par le super admin seulement. Elle part avec « Enregistrer la salle ».

## Comptes organisateurs et e-mails

- L'inscription envoie un code à 6 chiffres (15 minutes, 5 essais, 5 codes par heure et par adresse). Le compte n'est créé qu'avec le bon code, puis un e-mail de bienvenue part. Textes : `apps/api/src/mail/mails.ts`.
- Sans `SMTP_URL`, les e-mails sont écrits dans `STORAGE_DIR/mail` au lieu de partir : c'est là que se trouve le code en développement. En production, l'API refuse de démarrer sans `SMTP_URL`.

## Avant la mise en production

Marche à suivre : [DEPLOIEMENT.md](DEPLOIEMENT.md).


- `WEB_ORIGIN` et `SITE_URL` en https (le cookie de session devient alors « Secure »).
- Un proxy (nginx, Caddy…) devant le site, qui remplace l'en-tête `X-Forwarded-For` : les limites d'essais et d'appels s'appuient dessus. Sans lui, tous les visiteurs partagent la même limite.
- `STORAGE_DIR` sur un disque sauvegardé.
- `NODE_ENV=production` et `PAYMENT_SIMULATOR` retiré.
- Une seule instance de l'API, ou un verrou autour de la tâche qui tourne chaque minute dans `payments.service.ts`.
- Comptes Apple et Google Wallet de 8Tickets, demande d'accès « production » chez Google, et boutons officiels « Ajouter à… » fournis par Apple et Google.
