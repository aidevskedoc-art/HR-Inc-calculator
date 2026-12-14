/**
 * What each policy-document status means, in the words HR uses: what it is, what the app has
 * already done, and what HR does next. Used by the status cards, the explanation box and the
 * tooltips on the Upload → Policy documents screen.
 */
export interface DocStatusInfo {
  /** Status code from the API ('' = all). */
  key: string;
  label: string;
  icon: string;
  tone: 'info' | 'ok' | 'warn' | 'bad' | 'muted';
  /** One line on the card. */
  short: string;
  meaning: string;
  done: string;
  next: string;
}

export const DOC_STATUSES: DocStatusInfo[] = [
  {
    key: 'UPLOADED', label: 'Reading', icon: 'loader', tone: 'info',
    short: 'Being read now',
    meaning: 'The file is uploaded and waiting in the reading queue, or being read right now.',
    done: 'Saved the file safely (encrypted). It reads the text of the PDF, or uses OCR for photos and scans.',
    next: 'Nothing. It moves to another status by itself in a few seconds (scans can take a minute).',
  },
  {
    key: 'LINKED', label: 'Linked', icon: 'circle-check', tone: 'ok',
    short: 'Read and matched to an employee',
    meaning: 'The app read the policy and found the employee it belongs to.',
    done: 'Saved the policy details (insurer, policy number, period, premium, members), linked the employee, and added the policy to that employee\'s claim. The row shows which claim.',
    next: 'Open the claim (click its number on the row, or go to Claims), check the fields against the document, then send it on.',
  },
  {
    key: 'READ', label: 'Not linked', icon: 'user-x', tone: 'warn',
    short: 'Read, employee not found',
    meaning: 'The policy was read, but none of the four checks (file name, ID on policy, policy number, name + date of birth) found exactly one employee.',
    done: 'Saved the policy details. It is not in any claim yet.',
    next: 'Press "Choose employee" on the row. If the employee is missing from the master, import the master instead: the document then links by itself.',
  },
  {
    key: 'NEEDS_MANUAL', label: 'Enter by hand', icon: 'pencil', tone: 'warn',
    short: 'Fields could not be read',
    meaning: 'The app could not read the policy text. The reason is written on the row (password, blurred photo, damaged file...).',
    done: 'Saved the file. If the employee was found (for example from the file name), it is already in that employee\'s claim.',
    next: 'Open the claim and type the fields from the document. Not linked yet? Press "Choose employee" first. Or upload a clearer copy and it is read again.',
  },
  {
    key: 'DUPLICATE', label: 'Duplicate', icon: 'copy', tone: 'muted',
    short: 'Same file uploaded twice',
    meaning: 'Exactly the same file (byte for byte) was uploaded before, maybe under another name.',
    done: 'Kept it for the record. It was not read again and not added to any claim, so nothing is counted twice.',
    next: 'Nothing. The first copy is used.',
  },
  {
    key: 'FAILED', label: 'Failed', icon: 'circle-x', tone: 'bad',
    short: 'Could not be processed',
    meaning: 'Something stopped the work on this file. The reason is written on the row.',
    done: 'Only the file itself is saved; nothing was read from it.',
    next: 'Follow the reason on the row, then press "Read again" (↻). If it fails again, upload a new copy or tell IT (the technical detail is on the row).',
  },
];

export const ALL_DOCS: DocStatusInfo = {
  key: '', label: 'All', icon: 'list', tone: 'muted',
  short: 'Every document', meaning: '', done: '', next: '',
};

export function docStatusInfo(key: string): DocStatusInfo | undefined {
  return DOC_STATUSES.find((s) => s.key === key);
}
