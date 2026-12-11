import { Checkout } from "./pages/Checkout";
import { Home } from "./pages/Home";
import { Merchant } from "./pages/Merchant";
import { Portal } from "./pages/Portal";
import { href, useRoute } from "./router";
import { SessionProvider } from "./session";
import { ConnectModal, Logo, NetworkBadge, Toasts, WalletButton } from "./ui";

function Header({ minimal }: { minimal: boolean }) {
  const route = useRoute();
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Logo />
        {!minimal && (
          <nav className="topnav">
            <a href={href("")} className={route.page === "home" ? "active" : ""}>
              Product
            </a>
            <a href={href("portal")} className={route.page === "portal" ? "active" : ""}>
              Customer portal
            </a>
            <a href={href("merchant")} className={route.page === "merchant" ? "active" : ""}>
              Merchant dashboard
            </a>
            <a href="https://github.com/Minhcardanian/pullpay" target="_blank" rel="noreferrer">
              Developers
            </a>
          </nav>
        )}
        <div className="topbar-right">
          <NetworkBadge />
          {route.page !== "home" && <WalletButton />}
        </div>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="footer">
      <div className="footer-inner">
        <div>
          <Logo />
          <p className="muted small">Direct debit for Cardano. Open source, non-custodial.</p>
        </div>
        <div className="footer-links">
          <a href={href("merchant")}>Merchants</a>
          <a href={href("portal")}>Customers</a>
          <a href="https://github.com/Minhcardanian/pullpay" target="_blank" rel="noreferrer">
            GitHub
          </a>
          <a href="https://github.com/Minhcardanian/pullpay/blob/master/spec/pullpay.md" target="_blank" rel="noreferrer">
            Protocol spec
          </a>
        </div>
        <p className="muted small">
          Built on <a href="https://github.com/input-output-hk/contracts-library">contracts-library</a> · scaffolded with{" "}
          <a href="https://github.com/input-output-hk/cardano-init">cardano-init</a> · testnet software, not audited
        </p>
      </div>
    </footer>
  );
}

function Routes() {
  const route = useRoute();
  return (
    <>
      <Header minimal={route.page === "checkout"} />
      {route.page === "home" && <Home />}
      {route.page === "checkout" && <Checkout payload={route.payload} />}
      {route.page === "portal" && <Portal />}
      {route.page === "merchant" && <Merchant section={route.section} />}
      {route.page !== "checkout" && <Footer />}
      <ConnectModal />
      <Toasts />
    </>
  );
}

export function App() {
  return (
    <SessionProvider>
      <Routes />
    </SessionProvider>
  );
}
