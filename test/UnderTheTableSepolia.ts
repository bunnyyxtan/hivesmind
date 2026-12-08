import { ethers, fhevm } from "hardhat";
import { expect } from "chai";
import { deployments } from "hardhat";

describe("UnderTheTableSepolia (smoke test)", function () {
  before(function () {
    if (fhevm.isMock) {
      this.skip();
    }
  });

  it("reads deployed UnderTheTable contract on Sepolia", async function () {
    const dep = await deployments.get("UnderTheTable");
    const game = await ethers.getContractAt("UnderTheTable", dep.address);
    const nextId = await game.nextGameId();
    expect(nextId).to.be.gte(1n);
  });
});
