"""Closed error vocabulary. Never include SQL, local paths or database text."""

MESSAGES = {
    'approval_required': 'Match the pairing code in Settings → Connections.',
    'access_ended': 'Call connect again to request access.',
    'config_conflict': 'Check the existing client configuration.',
    'revoke_first': 'Revoke the previous database permission first.',
    'storage_error': 'Could not update the saved Codex permission.',
    'busy': 'Another request is running. Try later.',
    'invalid_request': 'Check the tool name and arguments against tools/list.',
    'scope_denied': 'Choose an approved database and game type.',
    'data_changed': 'The database changed or is rebuilding. Reconnect and try again.',
    'timeout': 'The time limit was reached. Narrow the query or aggregate before joining.',
    'unsafe_sql': 'Use one read-only SELECT or WITH. Only the tables from describe and analytical functions are allowed.',
    'invalid_sql': 'Invalid SQL. Check DuckDB syntax, column names, types and GROUP BY with describe.',
    'unknown_table': 'Unknown table. Call describe for the tables in this game type.',
    'resource_limit': 'Memory limit reached. Select fewer columns or reduce intermediate results.',
    'result_too_large': 'The first row or column names exceed the output budget. Select smaller values.',
    'query_error': 'The read failed. Check the query and retry with a smaller sample.',
}


class Denied(Exception):
    def __init__(self, code='scope_denied'):
        super().__init__(code)
        self.code = code

    def envelope(self):
        return {'error': {'code': self.code, 'message': MESSAGES[self.code]}}
