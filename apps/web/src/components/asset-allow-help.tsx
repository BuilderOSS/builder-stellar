import { HelpTip } from '@/components/ui';

/**
 * The precise Stellar term beneath the plain "Allow USDC in your wallet" wording: on Stellar,
 * allowing an asset is adding a trustline. Shown where that wording first appears in a flow.
 */
export function AssetAllowHelp({ code }: { code: string }) {
  return (
    <HelpTip label={`Allowing ${code}`}>
      On Stellar this is called a trustline: a setting on your account that lets it hold an asset other than XLM, such
      as {code}. Each one adds a small amount to the XLM your account keeps in reserve.
    </HelpTip>
  );
}
