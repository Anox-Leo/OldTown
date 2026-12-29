export const CORE_KINDS = [
  'offline',
  'device_revoked',
  'user_revoked',
  'not_paired',
  'unknown_person',
  'recipient_outdated',
  'not_linked',
  'quota',
  'too_large',
  'code_expired',
  'name_taken',
  'bad_code',
  'already_member',
  'busy',
  'file_expired',
  'interrupted',
  'file_corrupt',
  'file_unreadable',
  'save_failed',
  'storage',
  'invite_failed',
  'pairing_failed',
  'directory_alert',
  'update_required',
  'bad_url',
  'internal',
] as const;

export const CLIENT_KINDS = [
  'unavailable',
  'keys_lost',
  'relay_access',
  'notifications_off',
  'battery_restricted',
  'camera_denied',
  'wrong_qr',
  'not_oldtown_qr',
  'already_using',
  'lost_items',
  'no_app',
  'copy_failed',
  'nothing_to_send',
  'shared_unreadable',
  'image_refused',
  'no_code',
  'no_field',
  'page_forbidden',
] as const;

export type CoreKind = (typeof CORE_KINDS)[number];
export type ClientKind = (typeof CLIENT_KINDS)[number];
export type ErrorKind = CoreKind | ClientKind;

export type ErrorClass = 'passing' | 'retry' | 'gesture' | 'silent';
export type ErrorDisplay = 'none' | 'banner' | 'on_object' | 'brief';
export type ErrorAction =
  | 'retry'
  | 'cancel'
  | 'download'
  | 'reinstall'
  | 'restart'
  | 'open_app'
  | 'notification_settings'
  | 'battery_settings'
  | 'camera_settings'
  | 'type_code'
  | 'grant_relay'
  | 'rescan'
  | 'share'
  | 'ask_invite'
  | 'ok';
export type ErrorPlace =
  | 'send'
  | 'send_file'
  | 'download'
  | 'auto_download'
  | 'share_sheet'
  | 'attach'
  | 'join'
  | 'invite'
  | 'sponsor'
  | 'pairing_code'
  | 'pair_offer'
  | 'grant'
  | 'connection'
  | 'start'
  | 'setting'
  | 'device'
  | 'remove_device'
  | 'admin'
  | 'copy'
  | 'open_file'
  | 'receive'
  | 'photo'
  | 'delete';
export type ThisDevice = 'phone' | 'tablet' | 'computer';

export interface ErrorContext {
  place: ErrorPlace;
  admin: boolean;
  name?: string;
  count?: number;
  longOutage?: boolean;
  primary?: boolean;
  device?: ThisDevice;
}

export interface UserError {
  class: ErrorClass;
  display: ErrorDisplay;
  text?: string;
  actions: ErrorAction[];
  detail?: string;
}

export const BRIEF_MS = 4000;
export const LONG_OUTAGE_MS = 2 * 60 * 1000;

const LABELS: Record<ErrorAction, string> = {
  retry: 'Réessayer',
  cancel: 'Annuler',
  download: 'Télécharger',
  reinstall: 'Le réinstaller',
  restart: 'Recommencer',
  open_app: 'Ouvrir OldTown',
  notification_settings: 'Activer',
  battery_settings: 'Autoriser',
  camera_settings: 'Ouvrir les réglages',
  type_code: 'Saisir le code',
  grant_relay: 'Autoriser',
  rescan: 'Scanner à nouveau',
  share: 'Partager',
  ask_invite: 'En demander une autre',
  ok: 'OK',
};

export function actionLabel(action: ErrorAction): string {
  return LABELS[action];
}

export function isErrorKind(value: unknown): value is ErrorKind {
  return (
    typeof value === 'string' &&
    ((CORE_KINDS as readonly string[]).includes(value) ||
      (CLIENT_KINDS as readonly string[]).includes(value))
  );
}

export function kindOf(e: unknown): ErrorKind {
  const kind = typeof e === 'object' && e !== null ? (e as { kind?: unknown }).kind : undefined;
  return isErrorKind(kind) ? kind : 'internal';
}

type Shown = Omit<UserError, 'detail'>;

const NOTHING: Shown = { class: 'passing', display: 'none', actions: [] };

function thisDevice(context: ErrorContext): string {
  switch (context.device ?? 'phone') {
    case 'phone':
      return 'ce téléphone';
    case 'tablet':
      return 'cette tablette';
    case 'computer':
      return 'cet ordinateur';
  }
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function someone(context: ErrorContext): string {
  return context.name ?? 'Cette personne';
}

function isSend(place: ErrorPlace): boolean {
  return place === 'send' || place === 'share_sheet';
}

function isTransfer(place: ErrorPlace): boolean {
  return place === 'send_file' || place === 'download';
}

function failed(context: ErrorContext, cls: ErrorClass = 'retry'): Shown {
  const name = context.name;
  switch (context.place) {
    case 'send':
      return { class: cls, display: 'on_object', text: 'Message non envoyé.', actions: ['retry'] };
    case 'share_sheet':
      return {
        class: cls,
        display: 'on_object',
        text: 'Message non envoyé.',
        actions: ['retry', 'cancel'],
      };
    case 'send_file':
      return {
        class: cls,
        display: 'on_object',
        text: 'Envoi interrompu',
        actions: ['retry', 'cancel'],
      };
    case 'download':
      return {
        class: cls,
        display: 'on_object',
        text: 'Réception interrompue',
        actions: ['retry', 'cancel'],
      };
    case 'auto_download':
      return { class: 'passing', display: 'on_object', actions: ['download'] };
    case 'attach':
      return {
        class: cls,
        display: 'on_object',
        text: `${name ?? 'Ce fichier'} n'a pas pu être préparé.`,
        actions: ['retry'],
      };
    case 'join':
    case 'invite':
    case 'pair_offer':
      return {
        class: cls,
        display: 'on_object',
        text: `L'ajout de ${thisDevice(context)} n'a pas abouti.`,
        actions: ['restart'],
      };
    case 'sponsor':
      return {
        class: cls,
        display: 'on_object',
        text: "L'ajout n'a pas abouti.",
        actions: ['retry'],
      };
    case 'pairing_code':
      return {
        class: cls,
        display: 'on_object',
        text: "Le code n'a pas pu être créé.",
        actions: ['retry'],
      };
    case 'start':
      return {
        class: cls,
        display: 'banner',
        text: "OldTown n'a pas pu démarrer.",
        actions: ['retry'],
      };
    case 'setting':
    case 'grant':
      return {
        class: cls,
        display: 'brief',
        text: 'Réglage non enregistré : réessayez.',
        actions: [],
      };
    case 'device':
      return {
        class: cls,
        display: 'on_object',
        text: 'Modification non enregistrée.',
        actions: ['retry'],
      };
    case 'remove_device':
      return {
        class: cls,
        display: 'on_object',
        text: `Le retrait de ${name ?? 'cet appareil'} n'a pas abouti.`,
        actions: ['retry'],
      };
    case 'admin':
      return {
        class: cls,
        display: 'on_object',
        text: "L'action n'a pas abouti.",
        actions: ['retry'],
      };
    case 'copy':
      return { class: cls, display: 'brief', text: 'Copie impossible.', actions: [] };
    case 'open_file':
      return {
        class: cls,
        display: 'brief',
        text: 'Aucune application pour ouvrir ce fichier.',
        actions: ['share'],
      };
    case 'photo':
      return {
        class: cls,
        display: 'on_object',
        text: 'Photo non enregistrée.',
        actions: ['retry'],
      };
    case 'delete':
      return {
        class: cls,
        display: 'brief',
        text: 'Suppression impossible : réessayez.',
        actions: [],
      };
    case 'connection':
    case 'receive':
      return NOTHING;
  }
}

const DEAD_INVITE: Shown = {
  class: 'silent',
  display: 'on_object',
  text: 'Cette invitation ne marche plus.',
  actions: ['ask_invite'],
};

function told(context: ErrorContext, text: string, actions: ErrorAction[] = []): Shown {
  return {
    class: 'silent',
    display: isSend(context.place) || context.place === 'sponsor' ? 'on_object' : 'brief',
    text,
    actions,
  };
}

function gesture(text: string, actions: ErrorAction[], display: ErrorDisplay = 'banner'): Shown {
  return { class: 'gesture', display, text, actions };
}

function waiting(context: ErrorContext): Shown {
  if (context.place === 'connection') {
    return context.longOutage
      ? {
          class: 'passing',
          display: 'banner',
          text: 'Pas de connexion. Vos messages partiront dès son retour.',
          actions: ['retry'],
        }
      : NOTHING;
  }
  if (isSend(context.place) || isTransfer(context.place)) {
    return { class: 'passing', display: 'on_object', text: 'En attente', actions: [] };
  }
  if (context.place === 'auto_download' || context.place === 'receive') return NOTHING;
  return failed(context);
}

function shown(kind: ErrorKind, context: ErrorContext): Shown {
  const place = context.place;
  const here = thisDevice(context);
  switch (kind) {
    case 'offline':
      if (place === 'join' || place === 'invite') {
        return {
          class: 'retry',
          display: 'on_object',
          text: 'OldTown est injoignable : vérifiez votre connexion internet, puis réessayez.',
          actions: ['retry'],
        };
      }
      return waiting(context);
    case 'busy':
      return waiting(context);
    case 'unavailable':
      if (isSend(place) || isTransfer(place) || place === 'connection') return waiting(context);
      if (place === 'auto_download' || place === 'receive') return NOTHING;
      if (place === 'delete') return failed(context);
      return {
        class: 'retry',
        display: 'on_object',
        text: 'OldTown ne répond pas : réessayez.',
        actions: ['retry'],
      };
    case 'device_revoked':
      return gesture(`${capitalized(here)} n'a plus accès à OldTown.`, ['reinstall']);
    case 'user_revoked':
      return {
        class: 'silent',
        display: 'banner',
        text: 'Votre accès à OldTown a été retiré.',
        actions: [],
      };
    case 'not_paired':
      return gesture(`OldTown n'est pas encore prêt sur ${here}.`, ['open_app']);
    case 'unknown_person':
      return told(context, `${someone(context)} ne fait plus partie de vos contacts.`);
    case 'recipient_outdated':
      if (place === 'device') {
        return gesture('Mettez OldTown à jour sur cet appareil.', [], 'on_object');
      }
      if (place === 'delete') {
        return told(context, `${someone(context)} doit d'abord mettre OldTown à jour.`);
      }
      return told(
        context,
        `${someone(context)} doit mettre OldTown à jour pour recevoir vos messages.`,
      );
    case 'not_linked':
      return told(context, `${someone(context)} ne peut pas recevoir vos messages.`);
    case 'quota':
      if (place === 'join' || place === 'sponsor' || place === 'pair_offer') {
        return gesture(
          'Vous avez déjà 8 appareils. Retirez-en un dans « Mes appareils ».',
          [],
          'on_object',
        );
      }
      return told(
        context,
        `Trop de messages en attente pour ${context.name ?? 'cette personne'} : réessayez plus tard.`,
      );
    case 'too_large':
      return told(context, isSend(place) ? 'Message trop long.' : 'Fichier trop gros.');
    case 'code_expired':
      if (place === 'sponsor') {
        return {
          class: 'retry',
          display: 'on_object',
          text: "Ce code a expiré. Affichez-en un nouveau sur l'autre appareil.",
          actions: ['rescan'],
        };
      }
      if (place === 'pair_offer') {
        return {
          class: 'retry',
          display: 'on_object',
          text: 'Le code a expiré.',
          actions: ['restart'],
        };
      }
      if (place === 'invite') return DEAD_INVITE;
      return {
        class: 'retry',
        display: 'on_object',
        text: 'Ce code a expiré ou a déjà servi : demandez-en un nouveau.',
        actions: [],
      };
    case 'name_taken':
      return {
        class: 'retry',
        display: 'on_object',
        text:
          place === 'sponsor'
            ? 'Ce nom est déjà pris : choisissez-en un autre sur le nouvel appareil.'
            : 'Ce nom est déjà pris : choisissez-en un autre.',
        actions: place === 'sponsor' ? ['rescan'] : [],
      };
    case 'bad_code':
      if (place === 'sponsor') {
        return {
          class: 'retry',
          display: 'on_object',
          text: 'Ce QR code est incomplet : réessayez.',
          actions: ['rescan'],
        };
      }
      if (place === 'invite') {
        return {
          class: 'silent',
          display: 'on_object',
          text: "Ce lien n'est pas une invitation OldTown.",
          actions: [],
        };
      }
      return {
        class: 'retry',
        display: 'on_object',
        text: 'Ce code est incomplet : vérifiez-le.',
        actions: [],
      };
    case 'already_member':
      return {
        class: 'silent',
        display: 'on_object',
        text: 'Cet appareil fait déjà partie de vos appareils.',
        actions: ['rescan'],
      };
    case 'file_expired':
      return { class: 'silent', display: 'on_object', text: 'Fichier expiré', actions: [] };
    case 'interrupted':
    case 'file_corrupt':
      return failed(context);
    case 'file_unreadable':
      if (place === 'send_file') {
        return gesture(
          "Ce fichier n'est plus accessible : partagez-le de nouveau.",
          ['cancel'],
          'on_object',
        );
      }
      if (place === 'photo') return told(context, 'Image illisible.');
      return failed(context);
    case 'save_failed':
      if (place === 'download' || place === 'auto_download') {
        return {
          class: 'retry',
          display: 'on_object',
          text: "Fichier non enregistré : vérifiez l'espace libre.",
          actions: ['retry'],
        };
      }
      return failed(context);
    case 'storage':
      if (place === 'start') {
        return gesture(`OldTown doit être réinstallé sur ${here}.`, ['reinstall']);
      }
      return { class: 'silent', display: 'none', actions: [] };
    case 'keys_lost':
      return gesture(`OldTown doit être réinstallé sur ${here}.`, ['reinstall']);
    case 'invite_failed':
      return DEAD_INVITE;
    case 'pairing_failed':
      return {
        class: 'retry',
        display: 'on_object',
        text: `L'ajout de ${here} n'a pas abouti.`,
        actions: ['restart'],
      };
    case 'directory_alert':
      return { class: 'silent', display: 'none', actions: [] };
    case 'update_required':
      return gesture(`Mettez OldTown à jour sur ${here}.`, []);
    case 'bad_url':
      return {
        class: 'retry',
        display: 'on_object',
        text: context.admin ? 'Adresse invalide : elle commence par wss://' : 'Adresse invalide.',
        actions: [],
      };
    case 'internal':
      return failed(context, 'silent');
    case 'relay_access':
      if (isTransfer(place)) return gesture('', ['grant_relay'], 'on_object');
      if (place === 'grant') {
        return gesture(
          'Sans cette autorisation, OldTown ne peut pas échanger de fichiers.',
          ['grant_relay'],
          'on_object',
        );
      }
      return gesture('Autorisez OldTown une fois pour échanger des fichiers.', ['grant_relay']);
    case 'notifications_off':
      if (context.primary === false) return NOTHING;
      return gesture('Les notifications sont coupées : vous ne verrez pas les nouveaux messages.', [
        'notification_settings',
      ]);
    case 'battery_restricted':
      if (context.primary === false) return NOTHING;
      return gesture('Les messages peuvent arriver en retard.', ['battery_settings']);
    case 'camera_denied':
      return gesture(
        'La caméra est bloquée pour OldTown.',
        ['camera_settings', 'type_code'],
        'on_object',
      );
    case 'wrong_qr':
      return {
        class: 'silent',
        display: 'on_object',
        text:
          place === 'join' || place === 'invite'
            ? 'Ce QR code se scanne depuis un appareil qui a déjà OldTown.'
            : place === 'admin'
              ? "Ce n'est pas le QR code d'un appareil à ajouter."
              : 'Ce QR code ne sert pas à ajouter un appareil.',
        actions: ['rescan'],
      };
    case 'not_oldtown_qr':
      return {
        class: 'silent',
        display: 'on_object',
        text: "Ce n'est pas un QR code OldTown.",
        actions: ['rescan'],
      };
    case 'already_using':
      return {
        class: 'silent',
        display: 'brief',
        text: `${capitalized(here)} utilise déjà OldTown : ouvrez l'invitation sur le nouvel appareil.`,
        actions: [],
      };
    case 'lost_items': {
      if (context.admin) return { class: 'silent', display: 'none', actions: [] };
      const n = context.count ?? 1;
      return {
        class: 'silent',
        display: 'banner',
        text:
          n > 1
            ? `${n} messages reçus n'ont pas pu être affichés : demandez-les de nouveau.`
            : "Un message reçu n'a pas pu être affiché : demandez-le de nouveau.",
        actions: ['ok'],
      };
    }
    case 'no_app':
      return {
        class: 'silent',
        display: 'brief',
        text: 'Aucune application pour ouvrir ce fichier.',
        actions: ['share'],
      };
    case 'copy_failed':
      return { class: 'silent', display: 'brief', text: 'Copie impossible.', actions: [] };
    case 'nothing_to_send':
      return told(context, 'Rien à envoyer.');
    case 'shared_unreadable': {
      const n = context.count ?? 1;
      return {
        class: 'silent',
        display: 'on_object',
        text: n > 1 ? `${n} fichiers n'ont pas pu être lus.` : "1 fichier n'a pas pu être lu.",
        actions: [],
      };
    }
    case 'image_refused':
      return told(context, 'Cette image ne peut pas être envoyée.');
    case 'no_code':
      return told(context, 'Aucun code reçu encore valable.');
    case 'no_field':
      return gesture(
        'Aucun champ de code trouvé : cliquez dans le champ, puis refaites le raccourci.',
        [],
        'brief',
      );
    case 'page_forbidden':
      return told(context, 'Cette page ne peut pas être remplie.');
  }
}

export function userError(kind: ErrorKind, context: ErrorContext, detail?: string): UserError {
  const base = shown(kind, context);
  const text = base.text === '' ? undefined : base.text;
  const out: UserError = { class: base.class, display: base.display, actions: base.actions };
  if (text !== undefined) out.text = text;
  if (context.admin && detail) out.detail = detail;
  return out;
}
