import { FloatingInput } from "@/components/watermelon/floating-input";
import { formatAda, shortHash } from "../../lib/format";
import { CollateralGauge } from "../auction/Prospectus";
import type { WalletAsset } from "./chain";
import { type Draft, type Errors, ratioPct, scaled } from "./terms";

type Set = (k: keyof Draft, v: string) => void;

const asText = (hex: string) => {
  if (!/^([0-9a-f]{2})+$/i.test(hex)) return "";
  const s = hex.match(/../g)!.map((h) => String.fromCharCode(parseInt(h, 16))).join("");
  return /^[\x20-\x7e]+$/.test(s) ? s : "";
};

export function CollateralStep({ draft, errors, set, assets, walletReady }: { draft: Draft; errors: Errors; set: Set; assets: WalletAsset[] | undefined; walletReady: boolean }) {
  const ratio = ratioPct(draft);
  const lot = scaled(draft.lotAda, 6);
  const principal = lot && /^\d+$/.test(draft.targetLots) ? lot * BigInt(draft.targetLots) : null;
  const picked = (a: WalletAsset) => draft.policy.toLowerCase() === a.policy && draft.assetName.toLowerCase() === a.name;
  return (
    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section aria-labelledby="coll-asset" className="flex flex-col gap-5">
        <h3 id="coll-asset" className="text-lead">
          The asset you lock
        </h3>
        {walletReady ? (
          assets === undefined ? (
            <p role="status" className="text-body">Reading your wallet.</p>
          ) : assets.length === 0 ? (
            <p className="text-body">Your wallet holds no native assets. Enter the asset below if it sits in another wallet.</p>
          ) : (
            <ul aria-label="Assets in your wallet" className="flex flex-col divide-y divide-guilloche/50 border-y border-guilloche/60">
              {assets.map((a) => (
                <li key={a.policy + a.name}>
                  <button
                    type="button"
                    aria-pressed={picked(a)}
                    onClick={() => {
                      set("policy", a.policy);
                      set("assetName", a.name);
                    }}
                    className={`flex w-full items-baseline justify-between gap-3 px-2 py-2 text-left text-body ${picked(a) ? "bg-ink text-paper" : "hover:bg-ink/5"}`}
                  >
                    <span>{asText(a.name) || (a.name ? shortHash(a.name) : "Unnamed asset")}</span>
                    <span className="font-condensed num text-caption">
                      {shortHash(a.policy)} holds {a.quantity.toLocaleString("en-US")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : (
          <p className="text-body">Connect a preprod wallet to pick from your assets, or enter the asset below.</p>
        )}
        <FloatingInput label="Policy id" value={draft.policy} onValueChange={(v) => set("policy", v.trim())} error={errors.policy} hint="56 hexadecimal characters." autoComplete="off" spellCheck={false} className="font-condensed" />
        <FloatingInput label="Asset name (hex)" value={draft.assetName} onValueChange={(v) => set("assetName", v.trim())} error={errors.assetName} autoComplete="off" spellCheck={false} className="font-condensed" />
        <FloatingInput label="Quantity locked" value={draft.quantity} onValueChange={(v) => set("quantity", v.replace(/[^0-9]/g, ""))} error={errors.quantity} inputMode="numeric" hint="In the asset's smallest unit." autoComplete="off" />
      </section>

      <section aria-labelledby="coll-ratio" className="flex flex-col gap-4 lg:border-l lg:border-guilloche/60 lg:pl-10">
        <h3 id="coll-ratio" className="text-lead">
          Collateral ratio
        </h3>
        <FloatingInput label="Price of one unit (₳)" value={draft.priceAda} onValueChange={(v) => set("priceAda", v.replace(/[^0-9.]/g, ""))} error={errors.priceAda} inputMode="decimal" unit="₳" autoComplete="off" />
        <p className="border-l-2 border-ink pl-2 text-caption">Your price, not an oracle</p>
        <p className="text-caption text-guilloche-text">Gilt does not read a price feed. Bidders see the collateral and your ratio, and judge the price themselves.</p>
        {ratio === null ? (
          <p className="text-body">Enter a price to see how many times the collateral covers {principal ? formatAda(principal) : "the principal"}.</p>
        ) : (
          <div className="mt-2">
            <CollateralGauge ratio={ratio / 100} />
            <p className="mt-2 text-center text-body">
              Collateral worth <span className="num">{ratio}%</span> of the principal at your price.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
