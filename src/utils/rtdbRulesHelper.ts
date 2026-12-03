export function isPermissionDeniedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return msg.toLowerCase().includes('permission_denied') || msg.toLowerCase().includes('permission denied');
}

export const RECOMMENDED_RTDB_RULES_JSON = `{
  "rules": {
    "users": {
      ".read": "auth != null && (root.child('settings/admins/' + auth.uid).exists() || root.child('users/' + auth.uid + '/role').val() === 'admin' || auth.token.email === 'mohadebnogorcluster@gmail.com')",
      ".indexOn": ["email", "emailLower", "status"],
      "$uid": {
        ".read": "auth != null && (auth.uid === $uid || root.child('settings/admins/' + auth.uid).exists() || root.child('users/' + auth.uid + '/role').val() === 'admin' || auth.token.email === 'mohadebnogorcluster@gmail.com')",
        ".write": "auth != null && (auth.uid === $uid || root.child('settings/admins/' + auth.uid).exists() || root.child('users/' + auth.uid + '/role').val() === 'admin' || auth.token.email === 'mohadebnogorcluster@gmail.com')"
      }
    },
    "user_requests": {
      ".read": "auth != null && (root.child('settings/admins/' + auth.uid).exists() || root.child('users/' + auth.uid + '/role').val() === 'admin' || auth.token.email === 'mohadebnogorcluster@gmail.com')",
      ".indexOn": ["email", "emailLower", "status"],
      "$uid": {
        ".read": "auth != null && (auth.uid === $uid || root.child('settings/admins/' + auth.uid).exists() || root.child('users/' + auth.uid + '/role').val() === 'admin' || auth.token.email === 'mohadebnogorcluster@gmail.com')",
        ".write": "auth != null && (auth.uid === $uid || root.child('settings/admins/' + auth.uid).exists() || root.child('users/' + auth.uid + '/role').val() === 'admin' || auth.token.email === 'mohadebnogorcluster@gmail.com')"
      }
    },
    "approved_emails": {
      ".read": "auth != null",
      "$emailKey": {
        ".write": "auth != null && (root.child('settings/admins/' + auth.uid).exists() || root.child('users/' + auth.uid + '/role').val() === 'admin' || auth.token.email === 'mohadebnogorcluster@gmail.com' || newData.child('emailLower').val() === auth.token.email)"
      }
    },
    "voters": {
      ".read": "auth != null && (root.child('settings/admins/' + auth.uid).exists() || root.child('users/' + auth.uid + '/role').val() === 'admin' || root.child('users/' + auth.uid + '/status').val() === 'approved' || root.child('user_requests/' + auth.uid + '/status').val() === 'approved' || auth.token.email === 'mohadebnogorcluster@gmail.com')",
      ".write": "auth != null && (root.child('settings/admins/' + auth.uid).exists() || root.child('users/' + auth.uid + '/role').val() === 'admin' || auth.token.email === 'mohadebnogorcluster@gmail.com')"
    },
    "pending_uploads": {
      ".read": "auth != null",
      ".indexOn": ["uploadedByUid", "status"],
      "$uploadId": {
        ".write": "auth != null && (root.child('settings/admins/' + auth.uid).exists() || root.child('users/' + auth.uid + '/role').val() === 'admin' || auth.token.email === 'mohadebnogorcluster@gmail.com' || (newData.child('uploadedByUid').val() === auth.uid && newData.child('status').val() === 'pending'))"
      }
    },
    "settings": {
      ".read": "auth != null",
      "admins": {
        ".write": "auth != null && (auth.token.email === 'mohadebnogorcluster@gmail.com' || root.child('settings/admins/' + auth.uid).exists())"
      },
      "centers": {
        ".write": "auth != null && (root.child('settings/admins/' + auth.uid).exists() || root.child('users/' + auth.uid + '/role').val() === 'admin' || auth.token.email === 'mohadebnogorcluster@gmail.com')"
      },
      "seatPlans": {
        ".write": "auth != null && (root.child('settings/admins/' + auth.uid).exists() || root.child('users/' + auth.uid + '/role').val() === 'admin' || root.child('users/' + auth.uid + '/status').val() === 'approved' || root.child('user_requests/' + auth.uid + '/status').val() === 'approved' || auth.token.email === 'mohadebnogorcluster@gmail.com')"
      },
      "slipConfig": {
        ".write": "auth != null && (root.child('settings/admins/' + auth.uid).exists() || root.child('users/' + auth.uid + '/role').val() === 'admin' || root.child('users/' + auth.uid + '/status').val() === 'approved' || root.child('user_requests/' + auth.uid + '/status').val() === 'approved' || auth.token.email === 'mohadebnogorcluster@gmail.com')"
      }
    }
  }
}`;
