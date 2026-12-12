import { Link } from "react-router-dom";
import { Band, BTN_ON_INK, BTN_OUTLINE_INK } from "./Band";

function Side({ title, lead, points, to, action, primary }: { title: string; lead: string; points: string[]; to: string; action: string; primary: boolean }) {
  return (
    <div className="flex h-full flex-col">
      <h3 className="font-display text-h2">{title}</h3>
      <p className="mt-3 max-w-[40ch] text-lead">{lead}</p>
      <ul className="mt-6 flex-1 space-y-3 text-guilloche-light">
        {points.map((p) => (
          <li key={p} className="max-w-[44ch] border-t border-guilloche/50 pt-3 text-paper">
            {p}
          </li>
        ))}
      </ul>
      <Link to={to} className={`mt-8 self-start ${primary ? BTN_ON_INK : BTN_OUTLINE_INK}`}>
        {action}
      </Link>
    </div>
  );
}

export function Audience() {
  return (
    <Band tone="ink" labelledBy="aud-title" rule>
      <h2 id="aud-title" className="sr-only">
        For treasuries and for lenders
      </h2>
      <div className="grid items-stretch gap-16 lg:grid-cols-2 lg:gap-0">
        <div className="lg:pr-14">
          <Side
            title="For treasuries"
            lead="Borrow ADA against collateral you already hold, at a rate the market sets."
            points={["Lock collateral in a script and set the size, the maximum rate and the term.", "Receive the loan once it fills. Repay on a fixed schedule.", "Collateral comes back on the final repayment."]}
            to="/borrow"
            action="Borrow"
            primary
          />
        </div>
        <div className="lg:border-l lg:border-guilloche/60 lg:pl-14">
          <Side
            title="For lenders"
            lead="Seal a rate, lend at the clearing rate and collect a fixed coupon."
            points={["Bid on lots of ADA. Your rate stays hidden until you reveal it.", "Winning lots earn the clearing rate, which can only be lower than your bid.", "Hold a bond certificate and claim each coupon as it falls due."]}
            to="/auctions"
            action="Browse auctions"
            primary={false}
          />
        </div>
      </div>
    </Band>
  );
}
