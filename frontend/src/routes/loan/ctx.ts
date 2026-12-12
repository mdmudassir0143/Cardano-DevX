import type { CertView, OutRef } from "gilt-off-chain/browser";
import type { TxLabel } from "../../app/TxToasts";
import type { LoanSession } from "./chain";
import type { Loan, LoanModel } from "./model";

/** What every tab needs; the page builds it once. */
export interface LoanCtx {
  loanId: string;
  loan: Loan;
  m: LoanModel;
  /** Chain time, POSIX ms; 0 until read. */
  now: number;
  session: LoanSession | null;
  /** Why no transaction can build right now (no wallet, wrong network), if so. */
  gateReason?: string;
  isBorrower: boolean;
  /** The connected wallet's certificates of this loan. */
  certs: CertView[];
  /** Coupons of this loan in the connected wallet. */
  couponQty: bigint;
  run(label: TxLabel, fn: (s: LoanSession) => Promise<{ txHash: string }>): void;
}

export const sameRef = (a: OutRef, b: OutRef) => a.txHash === b.txHash && a.outputIndex === b.outputIndex;
