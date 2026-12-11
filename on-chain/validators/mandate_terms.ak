//// Delegated `mandate_terms` spender script (withdraw-0) for a
//// contracts-library smart wallet: every spend must land inside the mandate
//// window `[starts_at, ends_at]` and move no native token. It is stateless (its `Data` in the wallet's
//// `spenders` map is the canonical `0`) and plugs into the wallet through the
//// library's `reference_publish` / `reference_withdraw` framework, exactly
//// like the library's own reference scripts.

use cardano/address.{Credential, Script}
use cardano/assets.{AssetName}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/smart_wallet/withdrawal
use pullpay/mandate

validator mandate_terms(
  wallet: Credential,
  wallet_token_name: AssetName,
  starts_at: Int,
  ends_at: Int,
) {
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    and {
      mandate.params_valid(starts_at, ends_at),
      withdrawal.reference_publish(
        certificate,
        self,
        wallet,
        wallet_token_name,
        withdrawal.Spender,
        withdrawal.stateless_data_valid,
      ),
    }
  }

  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    withdrawal.reference_withdraw(
      self,
      wallet,
      wallet_token_name,
      own_hash,
      withdrawal.Spender,
      fn(tx) {
        mandate.charge_allowed(
          tx,
          wallet,
          wallet_token_name,
          starts_at,
          ends_at,
        )
      },
    )
  }

  else(_) {
    fail
  }
}
