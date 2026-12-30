"""Closed error vocabulary. Never include SQL, local paths or database text."""

MESSAGES = {
    'invalid_decision': 'Choose a decisions.action_index. Quiz requires a hero decision with known cards.',
    'replay_unavailable': 'No replay in the connected database and game type.',
    'desktop_unavailable': 'Open Mimir Poker or use surface=inline.',
    'mcp_disabled': 'Turn on the MCP server in Mimir Poker Settings → Connections.',
    'access_ended': 'Call connect again to request access.',
    'config_conflict': 'Check the existing client configuration.',
    'storage_error': 'Could not save the MCP settings. Check file permissions.',
    'busy': 'Another request is running. Try later.',
    'invalid_request': 'Check the tool name and arguments against tools/list.',
    'scope_denied': 'Turn off MCP before selecting another database.',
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
