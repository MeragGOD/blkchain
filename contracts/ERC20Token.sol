// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20; // >=0.8.20 cho OZ v5 là an toàn

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

contract MyERC20Token is ERC20, Ownable {
    constructor(uint256 initialSupply)
        ERC20("My Hardhat ERC20", "MHT")
        Ownable(msg.sender) // ✅ truyền owner cho Ownable (OZ v5)
    {
        // mint cho người deploy, nhân theo decimals
        _mint(msg.sender, initialSupply * (10 ** uint256(decimals())));
    }

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }
}
