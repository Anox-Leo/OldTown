import type { Alert } from '../platform/background';
import type { Item, OtpView } from '../shared/api';
import { AUTO_CACHE_MAX, isViewable } from '../shared/files';
import { humanSize } from '../shared/format';
import { postSummary } from '../shared/post';
import type { UserError } from '../shared/user-error';

const FILE_HINT = {
  open: 'Cliquer pour ouvrir',
  download: 'Cliquer pour télécharger',
  popup: 'Cliquer pour voir dans OldTown',
};

export const SAVE_FAILED: Alert = {
  title: 'OldTown : enregistrement impossible',
  message: 'Ce fichier n’est plus disponible.',
};

export function isWebLink(item: Item): boolean {
  return item.kind === 'link' && /^https?:\/\//i.test(item.body);
}

export function fileAction(item: Item): keyof typeof FILE_HINT {
  const file = item.file;
  if (!file || file.size > AUTO_CACHE_MAX) return 'popup';
  return isViewable(file.mime) ? 'open' : 'download';
}

export function itemAlert(title: string, item: Item): Alert {
  const file = item.file;
  return {
    title,
    message: file
      ? `📎 ${file.name} (${humanSize(file.size)})`
      : item.files
        ? item.body.slice(0, 500) || postSummary(item.files)
        : item.body.slice(0, 500),
    hint: file ? FILE_HINT[fileAction(item)] : isWebLink(item) ? 'Cliquer pour ouvrir' : undefined,
  };
}

export function foreignOtpAlert(title: string, sender: string, otp: OtpView): Alert {
  return { title, message: `Code de ${sender} : ${otp.display}` };
}

export function failedAlert({ text, detail, actions }: UserError): Alert {
  const generic = text === 'Message non envoyé.';
  return {
    title: generic ? 'OldTown' : 'Message non envoyé',
    message: [text, detail].filter(Boolean).join('\n'),
    action: actions.includes('retry') ? 'retry' : undefined,
  };
}

export function otpAlert(otp: OtpView, { filled = false, grant = false } = {}): Alert {
  const from = otp.senderName ? `${otp.senderName} (${otp.senderDomain})` : otp.senderDomain;
  return {
    title: `Code ${otp.display}`,
    message: filled
      ? `${from} : rempli dans la page.`
      : `${from}. Le raccourci (Alt+Shift+O) le remplit dans la page.`,
    warning: otp.verified
      ? undefined
      : 'Expéditeur non vérifié : regardez bien la page avant de saisir le code.',
    action: filled || !otp.verified ? undefined : grant ? 'grant-otp' : 'fill-otp',
  };
}
