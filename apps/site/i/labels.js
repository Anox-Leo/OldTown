import { VERSION } from './invite.js';

export const ANDROID = {
  file: `oldtown-v${VERSION}.apk`,
  app: 'OldTown',
  cancel: 'Annuler',
  ok: 'OK',
  settings: 'Paramètres',
  open: 'Ouvrir',
  install: 'Installer',
  warningTitle: 'Fichier potentiellement dangereux',
  downloadAnyway: 'Télécharger quand même',
  downloaded: 'Téléchargement terminé',
  unknownTitle: 'Applis inconnues non autorisées',
  allowTitle: 'Installer des applis inconnues',
  allowSource: 'Autoriser cette source',
  installTitle: 'Installer cette application ?',
  scanTitle: 'Analyse recommandée',
  scan: "Analyser l'application",
  installed: 'Application installée',
  notInstalled: 'Application non installée',
  blockedTitle: 'Installation bloquée',
  security: 'Sécurité et confidentialité',
  autoBlocker: 'Blocage automatique',
  openInBrowser: 'Ouvrir dans le navigateur',
};

const A = ANDROID;

export const STEPS = [
  { drawings: ['warning', 'downloaded'], text: `“${A.downloadAnyway}”, puis “${A.open}”.` },
  {
    drawings: ['allow'],
    text: `“${A.allowSource}” : allumez l'interrupteur, puis cliquez sur la flèche de retour.`,
  },
  { drawings: ['install'], text: `“${A.install}”.` },
  {
    drawings: ['scan'],
    text: `“${A.scan}” : Google vérifie OldTown. Attendez, puis choisissez “${A.install}”.`,
  },
  { drawings: ['installed'], text: `“${A.open}”.` },
];

export const SITUATIONS = [
  {
    id: 'warning',
    drawing: 'warning',
    title: 'Un avertissement sur le fichier',
    answer: [{ text: `Choisissez “${A.downloadAnyway}”.` }],
  },
  {
    id: 'nothing',
    drawing: 'shade',
    title: "Rien ne s'est passé",
    answer: [{ text: `Tirez le haut de l'écran vers le bas et cliquez sur “${A.file}”.` }],
    downloadAgain: true,
  },
  {
    id: 'unknown',
    drawing: 'unknown',
    title: '“Applis inconnues” non autorisées',
    answer: [
      { text: `Choisissez “${A.settings}”, allumez l'interrupteur, puis cliquez sur la flèche de retour.` },
    ],
  },
  {
    id: 'samsung',
    drawing: 'blocked',
    title: "Samsung bloque l'application, ou l'interrupteur est gris",
    answer: [
      { text: 'Votre Samsung bloque les installations.' },
      {
        text: `${A.settings} → ${A.security} → ${A.autoBlocker} : éteignez-le (votre code vous sera demandé), installez OldTown, `,
        strong: 'puis rallumez-le.',
      },
    ],
  },
  {
    id: 'scan',
    drawing: 'scan',
    title: `“${A.scan}”`,
    answer: [{ text: `Choisissez “${A.scan}”. Google la vérifie, puis choisissez “${A.install}”.` }],
  },
  {
    id: 'other',
    drawing: 'failed',
    title: `“${A.notInstalled}”, place insuffisante, ou autre`,
    answer: [],
    askHost: true,
  },
];
