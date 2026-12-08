// Asks macOS to confirm it's you — Touch ID, or your login password on Macs without it — before
// Local Notes reveals a secret. Exit code 0 = confirmed, 1 = cancelled/failed, 2 = unavailable.
//   auth-helper "reveal a secret"
import Foundation
import LocalAuthentication

let reason = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "unlock your secrets"
let context = LAContext()
var error: NSError?
guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else { exit(2) }
let done = DispatchSemaphore(value: 0)
var ok = false
context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { success, _ in
  ok = success
  done.signal()
}
done.wait()
exit(ok ? 0 : 1)
