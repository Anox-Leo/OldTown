import type { Alert } from '../platform/background';
import type { Item, OtpView } from '../shared/api';
import { AUTO_CACHE_MAX, isViewable } from '../shared/files';
import { humanSize } from '../shared/format';
import { postSummary } from '../shared/post';

const FILE_HINT = {
  open: 'Cliquer pour ouvrir',
  download: 'Cliquer pour télécharger',
  popup: 'Cliquer pour voir dans OldTown',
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
