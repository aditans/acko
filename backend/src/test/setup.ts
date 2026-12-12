import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Each test file gets a fresh throwaway database file.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claimdesk-test-'))
process.env.CLAIMS_DB_PATH = path.join(dir, 'test.db')
