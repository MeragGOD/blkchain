async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deployer:", deployer.address);

  const initialSupply = 1_000_000;
  const Token = await ethers.getContractFactory("MyERC20Token");
  const token = await Token.deploy(initialSupply);

  // v5: deployed(); v6: waitForDeployment()
  if (typeof token.deployed === "function") {
    await token.deployed();
  } else if (typeof token.waitForDeployment === "function") {
    await token.waitForDeployment();
  }

  // v5: address; v6: getAddress()/target
  const addr =
    token.address ??
    (typeof token.getAddress === "function"
      ? await token.getAddress()
      : token.target);

  console.log("ERC20 Token deployed at:", addr);

  const total =
    typeof token.totalSupply === "function"
      ? await token.totalSupply()
      : await token.read.totalSupply(); // phòng khi dùng ethers-contracts v6 style

  console.log("Total supply:", total.toString());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
