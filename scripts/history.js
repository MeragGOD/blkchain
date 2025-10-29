const { ethers } = require("hardhat");
const fs = require("fs");

function toLower(x) { return (x||"").toLowerCase(); }

async function isContract(provider, addr) {
  if (!addr) return false;
  const code = await provider.getCode(addr);
  return code && code !== "0x";
}

function tryLoadInterface(abiPath) {
  if (!abiPath) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(abiPath, "utf8"));
    const abi = raw.abi ?? raw; // artifact hoặc ABI thuần
    return new ethers.Interface(abi);
  } catch (e) {
    console.warn("⚠️ Không đọc được ABI:", e.message);
    return null;
  }
}

function decodeCall(iface, data) {
  if (!iface || !data || data === "0x") return null;
  try {
    const parsed = iface.parseTransaction({ data });
    return `${parsed.name}(${parsed.signature})`;
  } catch {
    // không decode được (không khớp ABI)
    return null;
  }
}

function decodeLogs(iface, logs) {
  if (!iface) return [];
  const out = [];
  for (const l of logs) {
    try {
      const e = iface.parseLog(l);
      out.push({ name: e.name, args: e.args });
    } catch { /* bỏ qua log không khớp ABI */ }
  }
  return out;
}

async function main() {
  const [,, addrArg, abiArg] = process.argv; // node scripts/history.js <ADDRESS> [ABI_JSON_PATH]
  if (!addrArg) {
    console.error("Usage: npx hardhat run scripts/history.js --network localhost <ADDRESS> [ABI_PATH]");
    process.exit(1);
  }
  const ADDRESS = addrArg;
  const iface = tryLoadInterface(abiArg);

  const provider = ethers.provider;
  const latest = await provider.getBlockNumber();

  const target = toLower(ADDRESS);
  const results = [];

  // Quét block theo batch để nhanh hơn
  const BATCH = 1000;
  for (let from = 0; from <= latest; from += BATCH) {
    const to = Math.min(from + BATCH - 1, latest);
    for (let n = from; n <= to; n++) {
      const block = await provider.getBlock(n, true); // include txs
      if (!block || !block.transactions) continue;
      for (const tx of block.transactions) {
        const fromAddr = toLower(tx.from);
        const toAddr   = tx.to ? toLower(tx.to) : null;

        if (fromAddr === target || toAddr === target) {
          const receipt = await provider.getTransactionReceipt(tx.hash);
          const toIsContract = await isContract(provider, tx.to);

          let callSig = null;
          if (toIsContract) callSig = decodeCall(iface, tx.data);

          const decodedEvents = decodeLogs(iface, receipt.logs);

          results.push({
            block: tx.blockNumber,
            hash: tx.hash,
            from: tx.from,
            to: tx.to,
            toIsContract,
            valueETH: Number(ethers.formatEther(tx.value)),
            method: callSig, // có thể null nếu không decode được
            status: receipt.status,
            gasUsed: receipt.gasUsed.toString(),
            events: decodedEvents.map(e => ({ name: e.name, args: e.args }))
          });
        }
      }
    }
  }

  // In gọn đẹp
  results.sort((a,b)=> a.block - b.block);
  for (const r of results) {
    console.log(`\n# Block ${r.block} | ${r.hash}`);
    console.log(`  from: ${r.from}`);
    console.log(`  to:   ${r.to} ${r.toIsContract ? "(contract)" : ""}`);
    console.log(`  value: ${r.valueETH} ETH | status: ${r.status} | gasUsed: ${r.gasUsed}`);
    if (r.method) console.log(`  method: ${r.method}`);
    if (r.events?.length) {
      console.log(`  events:`);
      for (const e of r.events) console.log(`    - ${e.name} ${JSON.stringify(e.args)}`);
    }
  }
  if (results.length === 0) {
    console.log(`(Không tìm thấy giao dịch liên quan đến ${ADDRESS})`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
