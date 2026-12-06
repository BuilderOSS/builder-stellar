import { safeMarkdownUrl } from '@/lib/safe-url';

export type ProposalMetadata = {
  title: string;
  description: string;
  url: string;
};

export type ProposalMetadataDraft = {
  title: string;
  description: string;
  url?: string;
};

export type ProposalMetadataValidation = {
  valid: boolean;
  message: string;
};

type ProposalMetadataKey = keyof ProposalMetadata;

function normalizeTitle(value: unknown) {
  const title = typeof value === 'string' ? value.trim() : '';
  return title || 'Untitled proposal';
}

function normalizeDescription(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The link as it is stored and shown: a bare address gains https://, and an address with any
 * scheme other than https, http, ipfs or mailto becomes empty. The link comes from the proposer,
 * and the chain accepts any text, so this runs when a proposal is read as well as when it is written.
 */
export function normalizeUrl(value: unknown) {
  if (typeof value !== 'string') return '';

  const url = value.trim();
  if (!url) return '';
  // A scheme is letters then a colon not followed by a digit ("localhost:3000" is a host and port).
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d)/.test(url)) return safeMarkdownUrl(url) ?? '';

  return `https://${url}`;
}

function hasDisallowedControlCharacters(value: string) {
  return /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value);
}

function decodeLooseEscapedString(value: string) {
  const encoder = new TextEncoder();
  const bytes: number[] = [];

  const append = (chunk: string) => {
    if (!chunk) return;
    bytes.push(...encoder.encode(chunk));
  };

  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    if (char !== '\\') {
      append(char);
      continue;
    }

    const escape = value[i + 1];
    if (!escape) {
      append('\\');
      break;
    }

    i += 1;

    if (escape === 'u') {
      const hex = value.slice(i + 1, i + 5);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        append(String.fromCharCode(Number.parseInt(hex, 16)));
        i += 4;
        continue;
      }
    }

    if (escape === 'x') {
      const hex = value.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        bytes.push(Number.parseInt(hex, 16));
        i += 2;
        continue;
      }
    }

    switch (escape) {
      case '\\':
        append('\\');
        break;
      case '"':
        append('"');
        break;
      case '/':
        append('/');
        break;
      case 'b':
        append('\b');
        break;
      case 'f':
        append('\f');
        break;
      case 'n':
        append('\n');
        break;
      case 'r':
        append('\r');
        break;
      case 't':
        append('\t');
        break;
      default:
        append(escape);
        break;
    }
  }

  return new TextDecoder().decode(new Uint8Array(bytes));
}

function extractLooseField(value: string, key: ProposalMetadataKey) {
  const pattern = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, 's');
  const match = value.match(pattern);
  if (!match) return undefined;

  return decodeLooseEscapedString(match[1]);
}

function decodeLooseMetadata(value: string): ProposalMetadata | null {
  const title = extractLooseField(value, 'title');
  const description = extractLooseField(value, 'description');
  const url = extractLooseField(value, 'url');

  if (typeof title === 'undefined' && typeof description === 'undefined' && typeof url === 'undefined') {
    return null;
  }

  return {
    title: normalizeTitle(title),
    description: normalizeDescription(description),
    url: normalizeUrl(url)
  };
}

function normalizeMetadata(value: Partial<ProposalMetadata> | null | undefined): ProposalMetadata | null {
  if (
    !value ||
    (typeof value.title === 'undefined' && typeof value.description === 'undefined' && typeof value.url === 'undefined')
  ) {
    return null;
  }

  return {
    title: normalizeTitle(value.title),
    description: normalizeDescription(value.description),
    url: normalizeUrl(value.url)
  };
}

/** Starts the proposer suffix the Governor checks (`governor::PROPOSER_SUFFIX_MARKER`). */
export const PROPOSER_SUFFIX_MARKER = '#proposer=';

/**
 * Bytes of the `#proposer=<address>` suffix (`governor::PROPOSER_SUFFIX_LEN`): the marker and a
 * 56-character account or contract address.
 */
export const PROPOSER_SUFFIX_BYTES = PROPOSER_SUFFIX_MARKER.length + 56;

const PROPOSER_SUFFIX = /#proposer=([A-Z2-7]{56})$/;

/**
 * Splits a description as stored on chain into the metadata text and the proposer named by its
 * `#proposer=` suffix, if it has one. Descriptions made before the suffix existed have none.
 */
export function splitProposerSuffix(value: string): { body: string; proposer: string | null } {
  const match = value.match(PROPOSER_SUFFIX);
  if (!match) return { body: value, proposer: null };
  return { body: value.slice(0, value.length - match[0].length), proposer: match[1] };
}

/**
 * The description as submitted: the metadata as JSON, then `#proposer=<address>` when a proposer is
 * given. The Governor accepts a description with that suffix only from that proposer, so no one
 * else can make the same proposal first (the proposal id does not include the proposer). The
 * suffix is part of the description, so the description hash covers it.
 */
export function encodeProposalMetadata(metadata: ProposalMetadataDraft, proposer?: string) {
  const json = JSON.stringify({
    title: normalizeTitle(metadata.title),
    description: normalizeDescription(metadata.description),
    url: normalizeUrl(metadata.url)
  });
  return proposer ? `${json}${PROPOSER_SUFFIX_MARKER}${proposer}` : json;
}

/** The Governor rejects a proposal whose encoded description (title, text and link as JSON) exceeds this. */
export const PROPOSAL_DESCRIPTION_MAX_BYTES = 4096;

/**
 * Bytes the proposal will use on-chain, counted on exactly what is submitted: the JSON and the
 * proposer suffix, which is reserved whether or not a wallet is connected yet.
 */
export function proposalDescriptionBytes(metadata: ProposalMetadataDraft) {
  return new TextEncoder().encode(encodeProposalMetadata(metadata)).length + PROPOSER_SUFFIX_BYTES;
}

export function validateProposalMetadataDraft(metadata: ProposalMetadataDraft): ProposalMetadataValidation {
  const title = metadata.title.trim();
  if (!title) {
    return { valid: false, message: 'Title is required.' };
  }

  const description = metadata.description.trim();
  if (!description) {
    return { valid: false, message: 'Description is required.' };
  }

  if (hasDisallowedControlCharacters(metadata.title) || hasDisallowedControlCharacters(metadata.description)) {
    return { valid: false, message: 'Title and description cannot contain control characters.' };
  }

  const url = normalizeUrl(metadata.url);
  if (metadata.url?.trim() && !url) {
    return { valid: false, message: 'Links must start with https://, http://, or ipfs://.' };
  }
  if (url) {
    try {
      const parsed = new URL(url);
      if (!parsed.hostname) {
        return { valid: false, message: 'URL must include a valid hostname.' };
      }
    } catch {
      return { valid: false, message: 'URL must be a valid web address.' };
    }
  }

  if (proposalDescriptionBytes(metadata) > PROPOSAL_DESCRIPTION_MAX_BYTES) {
    return {
      valid: false,
      message: 'This proposal is too long to submit. Shorten the text or move detail to the link.'
    };
  }

  return { valid: true, message: '' };
}

export function decodeProposalMetadata(stored: string): ProposalMetadata | null {
  const value = splitProposerSuffix(stored).body;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return decodeLooseMetadata(value);
    }

    return normalizeMetadata(parsed as Partial<ProposalMetadata>);
  } catch {
    return decodeLooseMetadata(value);
  }
}

export function parseProposalMetadata(value: string): ProposalMetadata {
  return (
    decodeProposalMetadata(value) ?? {
      title: 'Untitled proposal',
      description: splitProposerSuffix(value).body,
      url: ''
    }
  );
}
