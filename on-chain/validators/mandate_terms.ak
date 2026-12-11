//// `mandate_terms`: a stateless withdraw-0 spender script (its wallet datum
//// entry is the canonical `0`) built on the library's reference_publish and
//// reference_withdraw. See `pullpay/mandate`.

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
