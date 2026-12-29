const { execFile } = require('node:child_process');
const { access, mkdtemp, readFile, realpath, rm, stat, writeFile } = require('node:fs/promises');
const { constants } = require('node:fs');
const { tmpdir } = require('node:os');
const { isAbsolute, join } = require('node:path');
const { promisify } = require('node:util');

const signingSetupMessage = 'Configure a dedicated Action1 signing key and passphrase for this organization on the Marketplace server.';
const signingFailedMessage = 'Action1 could not sign this batch. Check the configured signing key and passphrase, then retry the failed endpoints.';

function createInstanceSigner(env = process.env, execute = promisify(execFile)) {
  async function signingFiles(organizationId) {
    const binary = env.ETP_ACTION1SIGN;
    const keyDirectory = env.ACTION1_CHAIN_ETP_KEY_DIR;
    const passphraseDirectory = env.ACTION1_CHAIN_ETP_PASSPHRASE_DIR;
    if (typeof organizationId !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(organizationId) ||
        ![binary, keyDirectory, passphraseDirectory].every(value => value && isAbsolute(value))) {
      throw new Error(signingSetupMessage);
    }
    try {
      const [keyRoot, passphraseRoot] = await Promise.all([realpath(keyDirectory), realpath(passphraseDirectory)]);
      const [key, passphrase] = await Promise.all([
        realpath(join(keyRoot, organizationId + '.key')),
        realpath(join(passphraseRoot, organizationId + '.passphrase'))
      ]);
      if (keyRoot === passphraseRoot || key === passphrase) throw new Error();
      await Promise.all([access(binary, constants.X_OK), ...[key, passphrase].map(async file => {
        const metadata = await stat(file);
        if (!metadata.isFile() || !metadata.size || (process.platform !== 'win32' && (metadata.mode & 0o077))) {
          throw new Error('Signing files must only be accessible to their owner.');
        }
        await access(file, constants.R_OK);
      })]);
      return { binary, key, passphrase };
    } catch {
      throw new Error(signingSetupMessage);
    }
  }

  async function sign(configuration) {
    const { binary, key, passphrase } = await signingFiles(configuration.organization_id);
    const work = await mkdtemp(join(tmpdir(), 'action1-chain-sign-'));
    const input = join(work, 'configuration.json');
    const output = join(work, 'signature.json');
    try {
      await writeFile(input, JSON.stringify(configuration), { mode: 0o600 });
      await execute(binary, [`--config=${input}`, `--action1-key=${key}`,
        `--passphrase-file=${passphrase}`, `--out=${output}`],
      { timeout: 60_000, maxBuffer: 128_000, windowsHide: true });
      const signature = JSON.parse(await readFile(output, 'utf8'));
      if (typeof signature?.alg !== 'string' || !signature.alg || typeof signature.kid !== 'string' || !signature.kid ||
          !Number.isInteger(signature.iat) || signature.iat <= 0 ||
          typeof signature.value !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(signature.value)) {
        throw new Error('Invalid signing output.');
      }
      return signature;
    } catch {
      throw new Error(signingFailedMessage);
    } finally {
      await rm(work, { force: true, recursive: true });
    }
  }

  return { check: signingFiles, sign };
}

module.exports = { createInstanceSigner, signingFailedMessage, signingSetupMessage };
