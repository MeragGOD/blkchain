// Usage (PowerShell):
// $env:TOKEN="0x..."; $env:OWNER="0x..."; $env:TO="0x..."; $env:AMOUNT="100"; $env:TIMES="3"; $env:SPENDER_IDX="1"
// npx hardhat run scripts/transfer-from.js --network localhost
//
// Usage (bash):
// TOKEN=0x... OWNER=0x... TO=0x... AMOUNT=100 TIMES=3 SPENDER_IDX=1 npx hardhat run scripts/transfer-from.js --network localhost

const hre = require("hardhat");
const { ethers } = hre;

const ERC20_ABI = [
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function transferFrom(address from, address to, uint256 value) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  // Add OZ v5 custom errors so we can decode them
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
  "error ERC20InsufficientBalance(address account, uint256 balance, uint256 needed)",
  "error ERC20InvalidSender(address sender)",
  "error ERC20InvalidReceiver(address receiver)"
];

function env(name, def) {
  const v = process.env[name];
  return (v === undefined || v === null || v === "") ? def : v;
}

async function resolveSpender(signers, { spenderPriv, spenderIdx, spenderAddr }) {
  if (spenderPriv) return new ethers.Wallet(spenderPriv, ethers.provider);
  if (spenderIdx !== undefined && String(spenderIdx) !== "") {
    const idx = Number(spenderIdx);
    if (!Number.isFinite(idx) || idx < 0 || idx >= signers.length) {
      throw new Error(`SPENDER_IDX=${spenderIdx} không hợp lệ`);
    }
    return signers[idx];
  }
  if (spenderAddr) {
    if (!ethers.isAddress(spenderAddr)) throw new Error(`SPENDER=${spenderAddr} không phải địa chỉ hợp lệ`);
    const lower = spenderAddr.toLowerCase();
    for (const s of signers) {
      const a = (typeof s.getAddress === "function") ? (await s.getAddress()) : s.address;
      if (String(a).toLowerCase() === lower) return s;
    }
    throw new Error(`Không tìm thấy signer nội bộ cho SPENDER=${spenderAddr}. Nếu là key ngoài, dùng SPENDER_PRIV_KEY.`);
  }
  return signers[1] ?? signers[0]; // default
}

async function main() {
  const tokenAddr   = env("TOKEN");
  const owner       = env("OWNER");
  const to          = env("TO");
  const amountHuman = String(env("AMOUNT", "1"));
  const times       = Number(env("TIMES", "1"));
  const spenderIdx  = env("SPENDER_IDX");
  const spenderAddr = env("SPENDER");
  const spenderPriv = env("SPENDER_PRIV_KEY");

  // Basic checks
  if (!tokenAddr || !owner || !to) throw new Error("Thiếu biến môi trường: TOKEN, OWNER, TO");
  if (!ethers.isAddress(tokenAddr)) throw new Error("TOKEN không hợp lệ");
  if (!ethers.isAddress(owner))     throw new Error("OWNER không hợp lệ");
  if (!ethers.isAddress(to))        throw new Error("TO không hợp lệ");
  if (to === ethers.ZeroAddress)    throw new Error("TO không thể là zero address");
  if (owner.toLowerCase() === to.toLowerCase()) throw new Error("OWNER và TO trùng nhau");
  if (!Number.isInteger(times) || times <= 0) throw new Error("TIMES phải là số nguyên dương");

  // Token exists?
  const code = await ethers.provider.getCode(tokenAddr);
  if (code === "0x") throw new Error(`Không có contract tại ${tokenAddr}. Sai mạng hoặc chưa deploy.`);

  // Resolve spender
  const signers = await ethers.getSigners();
  const spender = await resolveSpender(signers, { spenderPriv, spenderIdx, spenderAddr });
  const spenderAddress = (typeof spender.getAddress === "function") ? (await spender.getAddress()) : spender.address;

  const token = new ethers.Contract(tokenAddr, ERC20_ABI, spender);

  // Metadata
  let decimals = 18, symbol = "TOKEN";
  try { decimals = Number(await token.decimals()); } catch {}
  try { symbol = await token.symbol(); } catch {}
  const amount = ethers.parseUnits(amountHuman, decimals);

  // Logs
  const net = await ethers.provider.getNetwork();
  console.log("=== TRANSFER FROM ===");
  console.log("Network   :", `${net.name} (chainId=${net.chainId})`);
  console.log("Token     :", tokenAddr);
  console.log("Owner     :", owner);
  console.log("Spender   :", spenderAddress, (spenderIdx ? `(idx=${spenderIdx})` : (spenderAddr ? "(by address)" : (spenderPriv ? "(by privkey)" : ""))));
  console.log("Recipient :", to);
  console.log("Amount    :", `${amountHuman} ${symbol} (raw=${amount})`);
  console.log("Times     :", times);

  // State before
  const [allowance0, balOwner0, balTo0] = await Promise.all([
    token.allowance(owner, spenderAddress),
    token.balanceOf(owner),
    token.balanceOf(to),
  ]);
  console.log("Allowance     :", ethers.formatUnits(allowance0, decimals), symbol);
  console.log("Owner balance :", ethers.formatUnits(balOwner0, decimals), symbol);
  console.log("To balance    :", ethers.formatUnits(balTo0, decimals), symbol);

  const totalNeeded = amount * BigInt(times);
  if (allowance0 < totalNeeded) console.warn("⚠️  Cảnh báo: allowance có thể không đủ cho tổng số lần chuyển.");
  if (balOwner0   < totalNeeded) console.warn("⚠️  Cảnh báo: Owner balance có thể không đủ cho tổng số lần chuyển.");

  // Helper: decode custom error
  const iface = token.interface;

  for (let i = 1; i <= times; i++) {
    console.log(`\n[${i}/${times}] transferFrom(${owner}, ${to}, ${amount})`);
    // Dry-run để bắt lỗi sớm
    try {
      await token.transferFrom.staticCall(owner, to, amount);
    } catch (e) {
      console.error("staticCall revert:", e.shortMessage ?? e.message);
      if (e.data) {
        try {
          const parsed = iface.parseError(e.data);
          console.error("Custom error:", parsed.name, parsed.args);
        } catch {}
      }
      throw e; // dừng vòng lặp ngay
    }

    // Estimate gas + send
    let gasLimit = await token.estimateGas.transferFrom(owner, to, amount);
    gasLimit = gasLimit * 120n / 100n;
    const fee = await ethers.provider.getFeeData().catch(() => ({}));
    const tx = await token.transferFrom(owner, to, amount, {
      gasLimit,
      ...(fee.maxFeePerGas ? { maxFeePerGas: fee.maxFeePerGas } : {}),
      ...(fee.maxPriorityFeePerGas ? { maxPriorityFeePerGas: fee.maxPriorityFeePerGas } : {}),
    });
    console.log("tx hash:", tx.hash);
    const rc = await tx.wait();
    console.log("status :", rc.status === 1 ? "confirmed" : "failed");

    const left = await token.allowance(owner, spenderAddress);
    console.log("remaining allowance:", ethers.formatUnits(left, decimals), symbol);
  }

  const [balOwner1, balTo1] = await Promise.all([
    token.balanceOf(owner),
    token.balanceOf(to),
  ]);
  console.log("\n=== DONE ===");
  console.log("Owner balance ->", ethers.formatUnits(balOwner1, decimals), symbol);
  console.log("To balance    ->", ethers.formatUnits(balTo1, decimals), symbol);
}

main().catch((e) => { console.error(e); process.exit(1); });
