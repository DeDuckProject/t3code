// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "WristProtocol",
  platforms: [.macOS(.v13), .watchOS(.v10)],
  products: [.library(name: "WristProtocol", targets: ["WristProtocol"])],
  targets: [
    .target(name: "WristProtocol", path: "Shared"),
    .executableTarget(name: "WristProtocolChecks", dependencies: ["WristProtocol"], path: "Tests"),
  ]
)
