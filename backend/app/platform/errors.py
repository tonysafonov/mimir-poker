"""Closed error vocabulary. Never include raw request or database text."""

MESSAGES = {
    'approval_required': 'Match the pairing code in Settings → Connections.',
    'access_ended': 'Connect again and request a new approval.',
    'storage_error': 'Could not update the saved Codex permission.',
    'busy': 'Another request is running. Try later.',
    'select_columns': 'Row too large. Request one column at a time with the same offset.',
    'invalid_request': 'Check the v1 tool schema.',
    'reference_expired': 'Choose a current reference from this study.',
    'scope_denied': 'This report is not available for sharing.',
    'study_changed': 'Refresh both periods in Mimir Poker.',
    'timeout': 'The read took too long.',
    'unsupported_filter': 'Choose an approved metric and breakdown.',
}


class Denied(Exception):
    def __init__(self, code='scope_denied'):
        super().__init__(code)
        self.code = code

    def envelope(self):
        return {'error': {'code': self.code, 'message': MESSAGES[self.code]}}
