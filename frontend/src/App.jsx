import { useEffect, useMemo, useState } from "react";
import { BrowserProvider, Contract, parseUnits, formatUnits, Wallet, isAddress } from "ethers";
import erc20Abi from "./abi/erc20.json";
import { DEFAULT_TOKEN } from "./config";

export default function App() {
  // ====== Provider / Account ======
  const [provider, setProvider] = useState(null);
  const [signer, setSigner] = useState(null);
  const [account, setAccount] = useState("");
  const [chainId, setChainId] = useState("");
  const [ethBalance, setEthBalance] = useState("");

  // ====== Form ======
  const [spender, setSpender] = useState("");
  const [amount, setAmount] = useState("");
  const [decimals, setDecimals] = useState(DEFAULT_TOKEN.decimals);
  const [symbol, setSymbol] = useState(DEFAULT_TOKEN.symbol);
  const [transferOwner, setTransferOwner] = useState("");
  const [transferTo, setTransferTo] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  

  // ====== State ======
  const [status, setStatus] = useState("");
  const [currentAllowance, setCurrentAllowance] = useState("");
  const [tokenBalance, setTokenBalance] = useState("");
  const [txHistory, setTxHistory] = useState([]);

  // ====== Token contract ======
  const token = useMemo(() => {
    if (!provider) return null;
    return new Contract(DEFAULT_TOKEN.address, erc20Abi, signer ?? provider);
  }, [provider, signer]);

  // ====== Helpers ======
  const parseEthersError = (e) => {
    try {
      // common shapes
      if (e?.error?.message) return e.error.message;
      if (e?.data?.message) return e.data.message;
      if (e?.reason) return e.reason;
      if (e?.shortMessage) return e.shortMessage;
      if (e?.message) return e.message;
      try { return JSON.stringify(e); } catch { return String(e); }
    } catch { return String(e); }
  };

  const addTxToHistory = (txHash, type, meta = {}) => {
    const entry = {
      hash: txHash,
      type,
      token: DEFAULT_TOKEN.address,
      spender: spender || null,
      amount: meta.amount || null,
      timestamp: Date.now(),
      status: meta.status || 'pending'
    };
    setTxHistory(prev => [entry, ...prev].slice(0, 50));
  };

  const loadTokenBalance = async () => {
    if (!token || !account) return setTokenBalance('');
    try {
      const b = await token.balanceOf(account);
      setTokenBalance(formatUnits(b, decimals));
    } catch (e) {
      console.error('loadTokenBalance error', e);
      setTokenBalance('—');
    }
  };

  const updateTxStatus = (txHash, updates) => {
    setTxHistory(prev => prev.map(e => e.hash === txHash ? { ...e, ...updates } : e));
  };

  // persist txHistory per account to localStorage key `txHistory:<address>`
  useEffect(() => {
    try {
      const key = account ? `txHistory:${account.toLowerCase()}` : `txHistory:global`;
      localStorage.setItem(key, JSON.stringify(txHistory));
    } catch {}
  }, [txHistory, account]);

  // load txHistory for current account when account changes
  useEffect(() => {
    try {
      if (!account) return setTxHistory([]);
      const key = `txHistory:${account.toLowerCase()}`;
      const data = JSON.parse(localStorage.getItem(key) || "[]");
      setTxHistory(Array.isArray(data) ? data : []);
    } catch {
      setTxHistory([]);
    }
  }, [account]);

  useEffect(() => {
    // load token balance when token/account/decimals change
    loadTokenBalance();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, account, decimals]);

  // ====== Wallet Connect ======
  const connect = async () => {
    if (!window.ethereum) return setStatus("❌ Không thấy ví MetaMask.");
    try {
      const p = new BrowserProvider(window.ethereum);
      await p.send("eth_requestAccounts", []);
      const s = await p.getSigner();
      const addr = await s.getAddress();
      const net = await p.getNetwork();
      const bal = await p.getBalance(addr);
      // basic connect
      setProvider(p);
      setSigner(s);
      setAccount(addr);
      setChainId(net.chainId.toString());
      setEthBalance(formatUnits(bal, 18));

      // validate txHistory against node blockNumber to avoid "invalid block tag" errors
      try {
        const latest = await p.getBlockNumber();
        const key = `txHistory:${addr.toLowerCase()}`;
        const stored = JSON.parse(localStorage.getItem(key) || "[]");
        const maxStored = (Array.isArray(stored) ? stored : []).reduce((m, t) => {
          const bn = (t?.receipt && t.receipt.blockNumber) ? Number(t.receipt.blockNumber) : 0;
          return Math.max(m, bn);
        }, 0);
        if (maxStored > latest) {
          // frontend has history from a different chain instance (node restarted)
          setTxHistory([]);
          try { localStorage.removeItem(key); } catch {}
          setStatus(`⚠️ Node reset detected (chain at ${latest}). Đã xóa lịch sử giao dịch cũ.`);
        } else {
          setStatus("✅ Đã kết nối ví.");
        }
      } catch (e) {
        setStatus("✅ Đã kết nối ví. (không thể kiểm tra blockNumber)");
      }
    } catch (e) {
      setStatus(`❌ Kết nối thất bại: ${e.message}`);
    }
  };

  // ====== Kiểm tra token tồn tại ======
  useEffect(() => {
    const checkCode = async () => {
      if (!provider) return;
      const code = await provider.getCode(DEFAULT_TOKEN.address).catch(() => "0x");
      if (code === "0x") setStatus("❌ Token không tồn tại trên mạng hiện tại.");
    };
    checkCode();
  }, [provider]);

  // ====== Load symbol / decimals ======
  useEffect(() => {
    const loadMeta = async () => {
      if (!token) return;
      try {
        const [d, sym] = await Promise.all([
          token.decimals().catch(() => DEFAULT_TOKEN.decimals),
          token.symbol().catch(() => DEFAULT_TOKEN.symbol)
        ]);
        setDecimals(Number(d));
        setSymbol(sym);
      } catch {}
    };
    loadMeta();
  }, [token]);

  // ====== READ allowance ======
  const readAllowance = async () => {
    if (!token || !account || !spender) return setStatus("⚠️ Cần token, spender và ví.");
    if (!isAddress(spender.trim())) return setStatus("⚠️ Địa chỉ spender không hợp lệ.");
    try {
      // preflight: ensure contract code exists at configured address on current provider
      try {
        const code = await provider.getCode(DEFAULT_TOKEN.address).catch(() => "0x");
        if (!code || code === "0x") {
          return setStatus(`❌ Không tìm thấy contract tại ${DEFAULT_TOKEN.address} trên mạng hiện tại. Kiểm tra network / redeploy.`);
        }
      } catch (codeErr) {
        console.warn('Could not check contract code', codeErr);
      }

      const raw = await token.allowance(account, spender);
      // raw may be a BigNumber; guard if empty
      if (!raw) {
        throw new Error('Empty allowance result from provider');
      }
      setCurrentAllowance(formatUnits(raw, decimals));
      setStatus("ℹ️ Đọc allowance thành công.");
    } catch (e) {
      console.error('Allowance read error raw:', e);
      // common error: BAD_DATA when provider returned 0x — provide actionable guidance
      if (String(e).includes('could not decode result data') || String(e).includes('BAD_DATA')) {
        setStatus('❌ Lỗi đọc allowance: provider trả dữ liệu rỗng (0x). Kiểm tra network MetaMask có đang kết nối tới localhost và contract đã được deploy trên mạng đó không.');
      } else {
        setStatus(`❌ Lỗi đọc allowance: ${parseEthersError(e)}`);
      }
    }
  };

  // ====== APPROVE ======
  const approveAmount = async () => {
    if (!signer || !spender || !amount) return setStatus("⚠️ Cần spender, amount và ví.");
    if (!isAddress(spender.trim())) return setStatus("⚠️ Địa chỉ spender không hợp lệ.");
    try {
      // check ETH balance for gas
      try {
        const addr = await signer.getAddress();
        const bal = await provider.getBalance(addr).catch(() => null);
        if (bal != null) {
          // require at least 0.0001 ETH for gas (adjustable)
          const min = parseUnits("0.0001", 18);
          if (bal < min) return setStatus("⚠️ Số dư ETH thấp — không đủ gas để gửi giao dịch.");
        }
      } catch (bt) {
        // ignore balance check failures
      }

      const value = parseUnits(String(amount), decimals);

      // try estimate gas and add a 20% buffer
      let gasLimitOpt = {};
      try {
        const gasEstimate = await token.connect(signer).estimateGas.approve(spender.trim(), value).catch(() => null);
        if (gasEstimate) {
          // gasEstimate may be BigInt
          try {
            const gasLimit = gasEstimate * 120n / 100n;
            gasLimitOpt = { gasLimit };
          } catch {
            // fallback to numeric
            const g = Number(gasEstimate);
            gasLimitOpt = { gasLimit: Math.floor(g * 1.2) };
          }
        }
      } catch (ge) {
        // ignore estimate errors but keep going
        console.warn('gas estimate failed', ge);
      }

      // normalize gasLimit to hex string to avoid provider serialization issues
      if (gasLimitOpt && gasLimitOpt.gasLimit != null) {
        try {
          const gl = gasLimitOpt.gasLimit;
          if (typeof gl === 'bigint') {
            gasLimitOpt.gasLimit = '0x' + gl.toString(16);
          } else if (typeof gl === 'number') {
            gasLimitOpt.gasLimit = '0x' + Math.floor(gl).toString(16);
          } else if (typeof gl === 'string') {
            // assume already hex or decimal string; keep as-is
          }
        } catch (normErr) {
          console.warn('gasLimit normalization failed', normErr);
        }
      }

      // debug: log signer and params (helps diagnose eth_sendTransaction internal errors)
      try {
        const fromAddr = await signer.getAddress();
        console.log('approve params', { from: fromAddr, to: DEFAULT_TOKEN.address, spender: spender.trim(), value: value.toString(), gasLimitOpt });
      } catch (logErr) {
        console.warn('Could not read signer address for debug', logErr);
      }

      // primary attempt: call approve via contract helper with overrides
      let tx;
      try {
        tx = await token.connect(signer).approve(spender.trim(), value, gasLimitOpt);
      } catch (eApprove) {
        console.warn('approve() failed, will attempt fallbacks', eApprove);
        // fallback 1: try approve without overrides (let MetaMask estimate gas)
        try {
          tx = await token.connect(signer).approve(spender.trim(), value);
        } catch (eApprove2) {
          console.warn('approve() without overrides also failed', eApprove2);
          // fallback 2: send raw transaction data via signer (encode function data)
          try {
            const data = token.interface.encodeFunctionData('approve', [spender.trim(), value]);
            tx = await signer.sendTransaction({ to: DEFAULT_TOKEN.address, data });
          } catch (eRaw) {
            // give up — throw original error for outer catch to handle
            console.error('All approve fallbacks failed', { eApprove, eApprove2, eRaw });
            throw eRaw || eApprove2 || eApprove;
          }
        }
      }

      if (!tx) throw new Error('Không thể tạo giao dịch approve');
      setStatus(`⏳ Gửi approve tx: ${tx.hash}`);
      addTxToHistory(tx.hash, "approve", { amount });
      const r = await tx.wait();
      updateTxStatus(tx.hash, { status: "confirmed", receipt: r });
      setStatus(`✅ Approve thành công: ${tx.hash}`);
      readAllowance();
      // refresh token balance after approve
      try { await loadTokenBalance(); } catch {}
    } catch (e) {
      // log full raw error to console for debugging
      try { console.error('Approve raw error:', e); } catch {}
      // show a friendly message + the parsed message
      const parsed = parseEthersError(e);
      setStatus(`❌ Approve lỗi: ${parsed} (xem console để biết chi tiết)`);
    }
  };

  // ====== REVOKE ======
  const revoke = async () => {
    if (!signer || !spender) return setStatus("⚠️ Cần spender & ví.");
    try {
      const tx = await token.connect(signer).approve(spender.trim(), 0);
      setStatus(`⏳ Gửi revoke tx: ${tx.hash}`);
      addTxToHistory(tx.hash, "revoke", { amount: "0" });
      const r = await tx.wait();
      updateTxStatus(tx.hash, { status: "confirmed", receipt: r });
      setStatus(`✅ Đã revoke allowance.`);
      readAllowance();
    } catch (e) {
      setStatus(`❌ Revoke lỗi: ${parseEthersError(e)}`);
    }
  };

  // ====== TRANSFER FROM ======
  const transferFrom = async () => {
    if (!signer || !transferOwner || !transferTo || !transferAmount)
      return setStatus("⚠️ Nhập owner, recipient và amount.");
    if (!isAddress(transferOwner.trim()) || !isAddress(transferTo.trim())) return setStatus('⚠️ Owner/recipient address không hợp lệ.');
    try {
      const value = parseUnits(String(transferAmount), decimals);

      // pre-check owner balance and allowance to provide clearer errors
      try {
        const ownerBal = await token.balanceOf(transferOwner.trim()).catch(() => null);
        if (ownerBal != null && ownerBal.lt && ownerBal.lt(value)) {
          return setStatus('❌ Owner không đủ token để chuyển (balance thấp).');
        }
      } catch (be) {
        // ignore
      }

      try {
        // allowance should be set for the current signer (spender)
        const spenderAddr = await signer.getAddress();
        const allowance = await token.allowance(transferOwner.trim(), spenderAddr).catch(() => null);
        if (allowance != null && allowance.lt && allowance.lt(value)) {
          return setStatus('❌ Allowance không đủ. Hãy approve trước (owner phải approve spender).');
        }
      } catch (ae) {
        // ignore
      }

      // estimate gas to catch revert reasons early
      try {
        // estimateGas may not exist on all Contract wrappers or ABIs; guard property access
        let gasEstimate = null;
        try {
          const estimApi = token.connect(signer).estimateGas;
          if (estimApi && typeof estimApi.transferFrom === 'function') {
            gasEstimate = await estimApi.transferFrom(transferOwner.trim(), transferTo.trim(), value).catch(() => null);
          } else {
            gasEstimate = null;
          }
        } catch (innerEst) {
          console.warn('estimateGas.transferFrom not available', innerEst);
          gasEstimate = null;
        }
        if (!gasEstimate) {
          // could not estimate — likely revert; attempt a static call to get reason
          try {
            // try a static call (may provide revert reason)
            if (token.transferFrom && token.transferFrom.staticCall) {
              await token.transferFrom.staticCall(transferOwner.trim(), transferTo.trim(), value);
            } else if (token.callStatic && token.callStatic.transferFrom) {
              await token.callStatic.transferFrom(transferOwner.trim(), transferTo.trim(), value);
            }
          } catch (re) {
            console.error('transferFrom preflight error:', re);
            return setStatus(`❌ TransferFrom sẽ revert: ${parseEthersError(re)}`);
          }
        }
      } catch (ge) {
        console.error('Estimate gas error', ge);
        return setStatus(`❌ Không thể estimate gas: ${parseEthersError(ge)}`);
      }

      // send transaction (let signer/provider handle gas if needed)
      let tx;
      try {
        tx = await token.connect(signer).transferFrom(transferOwner.trim(), transferTo.trim(), value);
      } catch (eSend) {
        console.error('transferFrom send error:', eSend);
        // try decode custom error data if present
        try {
          const raw = eSend?.data || eSend?.error?.data || eSend?.error?.body || eSend?.body;
          if (raw && token && token.interface && typeof token.interface.parseError === 'function') {
            // raw may include hex with 0x prefix or a JSON string; ensure hex
            let hex = raw;
            if (typeof raw === 'object' && raw.data) hex = raw.data;
            if (typeof hex === 'string' && hex.startsWith('0x')) {
              try {
                const parsed = token.interface.parseError(hex);
                const pretty = `${parsed.name}(${parsed.args ? Object.values(parsed.args).join(', ') : ''})`;
                return setStatus(`❌ TransferFrom revert: ${pretty} (xem console)`);
              } catch (pe) {
                console.warn('parseError failed', pe);
              }
            }
          }
        } catch (decErr) {
          console.warn('error decoding revert data', decErr);
        }
        return setStatus(`❌ TransferFrom lỗi: ${parseEthersError(eSend)} (xem console)`);
      }

      setStatus(`⏳ Gửi transferFrom tx: ${tx.hash}`);
      addTxToHistory(tx.hash, "transferFrom", { amount: transferAmount });
      const r = await tx.wait();
      updateTxStatus(tx.hash, { status: "confirmed", receipt: r });
      setStatus(`✅ TransferFrom thành công: ${tx.hash}`);
      // refresh token balance after transfer
      try { await loadTokenBalance(); } catch {}
    } catch (e) {
      console.error('TransferFrom outer error', e);
      setStatus(`❌ TransferFrom lỗi: ${parseEthersError(e)}`);
    }
  };

  // ==========================
  // 🖥️ UI
  // ==========================
  return (
    <div style={{ maxWidth: 750, margin: "40px auto", fontFamily: "Inter, system-ui" }}>
      <h1>ERC-20 Allowance CRUD</h1>
      <p style={{ opacity: 0.8, marginTop: -8 }}>
        Connect → nhập spender → Read / Approve / Revoke / TransferFrom
      </p>

      {/* Connect */}
      <section style={{ padding: 16, border: "1px solid #ccc", borderRadius: 10, marginTop: 20 }}>
        <button onClick={connect}>🔌 Kết nối ví</button>
        <div style={{ marginTop: 8, lineHeight: 1.6 }}>
          <div><b>Account:</b> {account || "—"}</div>
          <div><b>ChainId:</b> {chainId || "—"}</div>
          <div><b>ETH balance:</b> {ethBalance || "—"}</div>
          <div><b>{symbol} balance:</b> {tokenBalance || "—"}</div>
        </div>
      </section>

      {/* Approve / Transfer */}
      <section style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginTop: 16 }}>
        {/* Approve */}
        <div style={{ border: "1px solid #eee", borderRadius: 8, padding: 12 }}>
          <h3>Approve (owner)</h3>
          <label>Token address
            <input value={DEFAULT_TOKEN.address} disabled style={{ width: "100%", opacity: 0.7, background: "#f9f9f9" }} />
          </label>
          <label>Spender address
            <input value={spender} onChange={e => setSpender(e.target.value)} placeholder="0xSpender..." style={{ width: "100%" }} />
          </label>
          <label>Amount ({symbol})
            <input value={amount} onChange={e => setAmount(e.target.value)} placeholder="vd: 100" style={{ width: "100%" }} />
          </label>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button onClick={readAllowance}>🔎 Read</button>
            <button onClick={approveAmount}>✅ Approve</button>
            <button onClick={revoke}>🧹 Revoke</button>
          </div>
          <div style={{ marginTop: 8 }}>
            <b>Current allowance:</b> {currentAllowance ? `${currentAllowance} ${symbol}` : "—"}
          </div>
        </div>

        {/* TransferFrom */}
        <div style={{ border: "1px solid #eee", borderRadius: 8, padding: 12 }}>
          <h3>TransferFrom (spender)</h3>
          <label>Owner address
            <input value={transferOwner} onChange={e => setTransferOwner(e.target.value)} placeholder="0xOwner..." style={{ width: "100%" }} />
          </label>
          <label>Recipient address
            <input value={transferTo} onChange={e => setTransferTo(e.target.value)} placeholder="0xRecipient..." style={{ width: "100%" }} />
          </label>
          <label>Amount ({symbol})
            <input value={transferAmount} onChange={e => setTransferAmount(e.target.value)} placeholder="vd: 50" style={{ width: "100%" }} />
          </label>
          <div style={{ marginTop: 8 }}>
            <button onClick={transferFrom}>▶️ TransferFrom</button>
          </div>
        </div>
      </section>

      {/* Transaction history */}
      <section style={{ marginTop: 24, border: "1px solid #eee", borderRadius: 8, padding: 12 }}>
        <h3>Transaction history</h3>
        <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
          <button onClick={() => { 
              const key = account ? `txHistory:${account.toLowerCase()}` : `txHistory:global`;
              try { localStorage.removeItem(key); } catch {}
              setTxHistory([]); setStatus("ℹ️ Đã xóa lịch sử.");
            }}>🧹 Clear</button>
          <button onClick={async () => {
            if (!provider) return setStatus("⚠️ Cần kết nối ví.");
            let updated = 0;
            for (const tx of txHistory.filter(t => t.status === "pending")) {
              const r = await provider.getTransactionReceipt(tx.hash).catch(() => null);
              if (r && r.confirmations > 0) {
                updateTxStatus(tx.hash, { status: "confirmed", receipt: r });
                updated++;
              }
            }
            setStatus(`ℹ️ Đã cập nhật ${updated} giao dịch.`);
          }}>🔄 Refresh</button>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid #ccc", textAlign: "left" }}>
                <th>Type</th><th>Spender</th><th>Amount</th><th>Time</th><th>Status</th><th>Tx</th>
              </tr>
            </thead>
            <tbody>
              {txHistory.length === 0 && (
                <tr><td colSpan={6} style={{ opacity: 0.7, padding: 8 }}>— Chưa có giao dịch —</td></tr>
              )}
              {txHistory.map((t, i) => (
                <tr key={t.hash + i} style={{ borderBottom: "1px solid #f0f0f0" }}>
                  <td>{t.type}</td>
                  <td style={{ fontFamily: "monospace", fontSize: 12 }}>{t.spender || "-"}</td>
                  <td>{t.amount}</td>
                  <td>{new Date(t.timestamp).toLocaleString()}</td>
                  <td>{t.status}</td>
                  <td>
                    <a href="#" title={t.hash}
                      onClick={e => { e.preventDefault(); navigator.clipboard.writeText(t.hash); setStatus("📋 Copied tx hash"); }}>
                      {t.hash.slice(0, 10)}…
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p style={{ marginTop: 16, color: "darkred" }}>{status}</p>
    </div>
  );
}
