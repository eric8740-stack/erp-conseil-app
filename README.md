# ERP Conseil — Espace Pro

Application web de gestion commerciale pour **ERP Conseil** (Eric Paysant, EI) :
devis, factures, clients et tableau de bord. 100 % côté navigateur — **aucun
serveur, aucun abonnement, aucune donnée envoyée à l'extérieur**.

## Fonctionnalités

- **Tableau de bord** : CA facturé, encaissé, devis en attente, taux d'acceptation
  et **relances** des factures en retard de paiement
- **Devis** : numérotation automatique `DEV-AAAA-NNN`, lignes dynamiques, calcul des totaux,
  **grilles tarifaires** à cocher, saisies dans Réglages et jamais dans ce dépôt (une prestation
  sans prix reste « à chiffrer », jamais 0 € ; la maintenance annuelle est hors du total de la première année)
- **Factures** : numérotation `FAC-AAAA-NNN`, conversion d'un devis accepté en 1 clic,
  **échéance automatique** (date + délai de paiement) et **suivi des encaissements**
- **Bilan annuel** : CA facturé et encaissé par mois, par année, **export CSV** pour
  vos déclarations
- **Clients** : carnet d'adresses réutilisable
- **Demandes d'intervention** : formulaire public, réception des demandes,
  conversion en devis en un clic (création automatique du client)
- **Satisfaction client** : génération de liens d'avis, formulaire public à vos
  couleurs, note moyenne, taux de recommandation et répartition des notes
- **Logo personnalisé** affiché en tête des devis et factures
- **Export PDF** professionnel (impression navigateur) conforme à votre modèle et
  aux mentions légales EI (TVA non applicable, art. 293 B du CGI)
- **Sauvegarde / restauration** des données via fichier JSON
- Réglages : coordonnées, logo, délai de paiement, mentions, préfixes de numérotation

## Utilisation

Ouvrez simplement `index.html` dans un navigateur — rien à installer.

Les données sont enregistrées dans le **stockage local du navigateur**.
Pensez à **exporter régulièrement une sauvegarde** (Réglages → Exporter).
Pour changer d'ordinateur : exportez d'un côté, importez de l'autre.

## Déploiement gratuit (GitHub Pages)

1. Poussez ces fichiers à la racine d'un dépôt GitHub.
2. *Settings → Pages → Branch : `main` / `/root`*.
3. L'application sera servie sur `https://<utilisateur>.github.io/<dépôt>/`.

> Dépôt public : seul **le code** est public, **vos données** restent dans
> votre navigateur. Pour générer un PDF, utilisez « Aperçu / PDF » puis
> « Enregistrer au format PDF » dans la boîte d'impression.

## Satisfaction client (avis)

Le recueil d'avis est **optionnel** et désactivé par défaut. Les réponses sont
stockées dans **votre** base Airtable, via un petit script Google (gratuit) qui
garde votre clé Airtable secrète — **aucune donnée ne transite par ce site**.

**Fichiers concernés**

- `satisfaction.html` — formulaire public d'avis (notation 5 étoiles,
  recommandation, commentaire, email facultatif, consentement de publication).
  Pré-remplissable via l'URL : `satisfaction.html?client=…&mission=…`.
- `google-apps-script/Code.gs` — relais sécurisé Apps Script ↔ Airtable
  (`doPost` enregistre un avis, `doGet` renvoie les avis triés par date).

**Activation (résumé)**

1. Suivez les **4 étapes** détaillées en tête de `google-apps-script/Code.gs`
   (jeton Airtable, collage du script, propriété `AIRTABLE_TOKEN`, déploiement
   en application web « Tout le monde »).
2. Copiez l'URL de déploiement `…/exec` et collez-la :
   - dans **Réglages → Satisfaction client → Endpoint de lecture des avis** ;
   - dans la constante `ENDPOINT` de `satisfaction.html`.
3. Renseignez aussi l'**URL du formulaire** (`…/satisfaction.html`) dans les
   Réglages pour générer des liens d'avis (bouton « ⭐ Lien d'avis » sur chaque
   devis/facture, ou « Générer un lien d'avis » dans l'onglet Satisfaction).

> Tant que la constante `ENDPOINT` est vide, `satisfaction.html` tourne en
> **mode démonstration** (rien n'est enregistré).

## Demandes d'intervention

Formulaire public `demande.html` permettant à un prospect de décrire son besoin
(coordonnées, type de besoin, description, mode sur site / à distance, délai,
budget). Les demandes arrivent dans la table Airtable **Demandes** via le **même
relais** Apps Script que la satisfaction (même URL `…/exec`, routage par le champ
`type`).

Dans l'app, l'onglet **Demandes** affiche les KPI (reçues / nouvelles / sur site)
et la liste ; depuis le détail d'une demande, le bouton **« → Convertir en devis »**
crée le client si besoin et ouvre un nouveau devis pré-rempli.

**Activation côté Apps Script :** remplacer le code par le nouveau
`google-apps-script/Code.gs`, exécuter une fois la fonction **`setupDemandes`**
(crée la table), redéployer une **« Nouvelle version »**, puis renseigner le lien
du formulaire dans **Réglages → Demandes d'intervention**. Le jeton Airtable doit
inclure le scope `schema.bases:write` pour `setupDemandes` (sinon créer la table à
la main).

## Pile technique

HTML / CSS / JavaScript natif, sans dépendance ni étape de build.
La satisfaction et les demandes utilisent Airtable + Google Apps Script (optionnel).
