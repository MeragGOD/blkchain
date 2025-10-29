// scripts/fund.js
// Usage (PowerShell):
// $env:TO="0x..."; $env:AMOUNT="0.05"; npx hardhat run scripts/fund.js --network localhost

const hre = require("hardhat");
const { ethers } = hre;

function env(name, def) {
  return process.env[name] ?? def;
}

async function main() {
  const to = env('TO');
  const amount = env('AMOUNT', '0.05');
  if (!to) throw new Error('Set TO env var (address to fund)');

  const signers = await ethers.getSigners();
  const funder = signers[0];
  console.log('Funder:', await funder.getAddress());
  console.log(`Sending ${amount} ETH to ${to} ...`);
  const tx = await funder.sendTransaction({ to, value: ethers.parseEther(String(amount)) });
  console.log('tx hash:', tx.hash);
  await tx.wait();
  console.log('Done.');
}

main().catch(e => { console.error(e); process.exit(1); });
