// Usage (PowerShell):
// $env:TOKEN="0x..."; $env:SPENDER="0x..."; $env:AMOUNT="1000"; $env:OWNER_IDX="0"; npx hardhat run scripts/approve-owner.js --network localhost
// Usage (bash):
// TOKEN=0x... SPENDER=0x... AMOUNT=1000 OWNER_IDX=0 npx hardhat run scripts/approve-owner.js --network localhost
// Optional: MAX=1 để approve MaxUint256

const hre = require("hardhat");
const { ethers } = hre;

const ERC20_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)"
];

function env(name, def) {
  const v = process.env[name];
  return (v === undefined || v === null || v === "") ? def : v;
}

async function main() {
  const tokenAddr   = env("TOKEN");
  const spender     = env("SPENDER");
  const amountHuman = String(env("AMOUNT", "1000"));
  const ownerIdx    = Number(env("OWNER_IDX", "0"));   // chọn owner theo index Hardhat
  const useMax      = String(env("MAX", "0")) === "1";

  if (!tokenAddr || !spender) throw new Error("Missing env vars: TOKEN and SPENDER are required");
  if (!ethers.isAddress(tokenAddr)) throw new Error("TOKEN is not a valid address");
  if (!ethers.isAddress(spender))   throw new Error("SPENDER is not a valid address");
  if (spender === ethers.ZeroAddress) throw new Error("SPENDER cannot be zero address");

  // 1) Token phải tồn tại trên chain hiện tại
  const code = await ethers.provider.getCode(tokenAddr);
  if (code === "0x") throw new Error(`No contract code at ${tokenAddr}. Did you deploy on this network?`);

  const signers = await ethers.getSigners();
  const owner = signers[Number.isFinite(ownerIdx) ? ownerIdx : 0] ?? signers[0];
  const token = new ethers.Contract(tokenAddr, ERC20_ABI, owner);

  // metadata
  let decimals = 18, symbol = "TOKEN";
  try { decimals = Number(await token.decimals()); } catch {}
  try { symbol   = await token.symbol(); } catch {}

  const rawAmount = useMax ? ethers.MaxUint256 : ethers.parseUnits(amountHuman, decimals);

  const net = await ethers.provider.getNetwork();
  console.log("=== APPROVE OWNER ===");
  console.log("Network :", `${net.name} (chainId=${net.chainId})`);
  console.log("Token   :", tokenAddr);
  console.log("Owner   :", await owner.getAddress());
  console.log("Spender :", spender);
  console.log("Amount  :", useMax ? `MAX (${ethers.MaxUint256})` : `${amountHuman} ${symbol} (raw=${rawAmount})`);

  // Allowance hiện tại
  const current = await token.allowance(await owner.getAddress(), spender);
  console.log("Current allowance:", ethers.formatUnits(current, decimals), symbol);
  if (current >= rawAmount) {
    console.log("Skip: allowance is already sufficient.");
    return;
  }

  // 2) Preflight: thử staticCall; nếu fail, thử kiểu USDT (set 0 trước)
  let needZeroFirst = false;
  try {
    await token.approve.staticCall(spender, rawAmount);
  } catch (e) {
    console.log("approve.staticCall failed -> will try USDT-style (approve 0 then target)");
    needZeroFirst = true;
  }

  // 3) Estimate gas + buffer, kèm EIP-1559 fee nếu provider trả về
  const fee = await ethers.provider.getFeeData().catch(() => ({}));

  if (needZeroFirst && current > 0n) {
    let gasLimit0 = await token.estimateGas.approve(spender, 0n);
    gasLimit0 = gasLimit0 * 120n / 100n;
    const tx0 = await token.approve(spender, 0n, {
      gasLimit: gasLimit0,
      ...(fee.maxFeePerGas ? { maxFeePerGas: fee.maxFeePerGas } : {}),
      ...(fee.maxPriorityFeePerGas ? { maxPriorityFeePerGas: fee.maxPriorityFeePerGas } : {}),
    });
    console.log("tx(approve 0) :", tx0.hash);
    await tx0.wait();
  }

  let gasLimit = await token.estimateGas.approve(spender, rawAmount);
  gasLimit = gasLimit * 120n / 100n; // +20%

  const tx = await token.approve(spender, rawAmount, {
    gasLimit,
    ...(fee.maxFeePerGas ? { maxFeePerGas: fee.maxFeePerGas } : {}),
    ...(fee.maxPriorityFeePerGas ? { maxPriorityFeePerGas: fee.maxPriorityFeePerGas } : {}),
  });

  console.log("tx hash :", tx.hash);
  const receipt = await tx.wait();
  console.log("status  :", receipt.status === 1 ? "confirmed" : "failed");

  const newAllowance = await token.allowance(await owner.getAddress(), spender);
  console.log("New allowance:", ethers.formatUnits(newAllowance, decimals), symbol);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
