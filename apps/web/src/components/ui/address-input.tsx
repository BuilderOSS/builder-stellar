'use client';

import { type ComponentProps, useEffect, useId, useRef, useState } from 'react';

import { namesFromAnotherNetwork, SOROBAN_DOMAINS } from '@/config/names';
import { activeNetworkLabel, activeNetworkName } from '@/lib/active-network';
import { isLookupName, type NameLookup, parseNameInput } from '@/lib/names/name-input';
import { useNameLookup } from '@/lib/names/use-name-lookup';

import { FieldHelperText } from './field';
import { Input } from './input';

type InputProps = Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'defaultValue'>;

function lookupMessage(lookup: NameLookup): string {
  switch (lookup.status) {
    case 'found':
      return lookup.source === 'soroban-domains' && namesFromAnotherNetwork(activeNetworkName())
        ? `${lookup.name} points to ${lookup.address}. The name is registered on Stellar ${SOROBAN_DOMAINS.network.label.toLowerCase()}; the same account works on ${activeNetworkLabel()}.`
        : `${lookup.name} points to ${lookup.address}.`;
    case 'not-found':
      // A .xlm name may belong to XLM Domains, a separate list reached by federation instead.
      return lookup.name.endsWith('.xlm')
        ? `No address is registered for ${lookup.name} with Soroban Domains. For an XLM Domains name, type ${lookup.name.slice(0, -4)}*xlm.domains.`
        : `No address is registered for ${lookup.name}.`;
    case 'expired':
      return `${lookup.name} has expired, so it points to no address.`;
    case 'unusable':
      return lookup.reason;
    case 'unavailable':
      return `${lookup.name} could not be looked up right now. Try again, or paste the address.`;
  }
}

/**
 * An address field that also accepts a name: a `.xlm` name (Soroban Domains) or a federation
 * address such as `alice*example.com`. It shows what the user typed, and gives `onChange` the
 * resolved G… address once a name is found, so the form keeps only addresses and its validation
 * is unchanged. Until a name resolves, `onChange` receives the name itself, which no address
 * check accepts. The address a name pointed to is shown in full so the user can check it.
 */
export function AddressInput({
  value,
  onChange,
  'aria-describedby': describedBy,
  ...props
}: InputProps & { value: string; onChange: (value: string) => void }) {
  const statusId = useId();
  const [text, setText] = useState(value);
  const emitted = useRef(value);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  // A value set from outside (a reset, an edited draft) replaces the text; our own does not.
  useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value;
      setText(value);
    }
  }, [value]);

  const { lookup, pending } = useNameLookup(text);

  useEffect(() => {
    if (lookup?.status !== 'found' || emitted.current === lookup.address) return;
    emitted.current = lookup.address;
    onChangeRef.current(lookup.address);
  }, [lookup]);

  function handleChange(next: string) {
    setText(next);
    const input = parseNameInput(next);
    const emit = input.kind === 'address' ? input.address : next;
    emitted.current = emit;
    onChangeRef.current(emit);
  }

  const showStatus = isLookupName(text);
  const status = pending ? `Looking up ${text.trim()}…` : lookup ? lookupMessage(lookup) : '';

  return (
    <>
      <Input
        {...props}
        value={text}
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        aria-describedby={[describedBy, showStatus ? statusId : undefined].filter(Boolean).join(' ') || undefined}
        onChange={(event) => handleChange(event.target.value)}
      />
      {showStatus && status ? (
        <FieldHelperText id={statusId} aria-live="polite">
          {status}
        </FieldHelperText>
      ) : null}
    </>
  );
}
