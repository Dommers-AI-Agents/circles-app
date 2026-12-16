import Testing
@testable import Circles_iOS

struct RoundLabelSheetTests {
    private func totem(_ ids: [String], startAt: Int = 1) -> RoundLabelSheet {
        RoundLabelSheet(design: .totem, venueIds: ids, startAt: startAt)
    }

    @Test func queryNamesMatchTheServer() {
        #expect(totem(["a", "b"], startAt: 5).queryParams == ["venueIds": "a,b", "startAt": "5"])
        #expect(RoundLabelSheet(design: .table, venueIds: ["a"], startAt: 2).queryParams == ["venueIds": "a", "startAt": "2", "copies": "1"])
    }

    @Test func eachDesignHasItsOwnEndpoint() {
        #expect(RoundLabelSheet.Design.totem.endpoint == "rewards/stickers/totem")
        #expect(RoundLabelSheet.Design.table.endpoint == "rewards/stickers/table")
    }

    @Test func twentyLabelsToASheet() {
        #expect(RoundLabelSheet.perSheet == 20)
        #expect(totem([]).sheetCount == 0)
        #expect(totem(Array(repeating: "x", count: 20)).sheetCount == 1)
        #expect(totem(["a"], startAt: 20).sheetCount == 1)
        #expect(totem(["a", "b"], startAt: 20).sheetCount == 2)
        #expect(totem(Array(repeating: "x", count: 21)).sheetCount == 2)
    }

    @Test func clearLabelsAreATableStickerChoice() {
        let clear = RoundLabelSheet(design: .table, venueIds: ["a"], startAt: 1, copies: 4, stock: .clear)
        #expect(clear.queryParams["stock"] == "clear")
        #expect(clear.fileName == "FavCircles table stickers - 1 store, 4 each - Avery 94506 clear.pdf")
        // White is the server's default: nothing extra is sent
        #expect(RoundLabelSheet(design: .table, venueIds: ["a"]).queryParams["stock"] == nil)
        // A Totem label has no background to leave out
        let totemSheet = RoundLabelSheet(design: .totem, venueIds: ["a"], stock: .clear)
        #expect(totemSheet.queryParams["stock"] == nil)
        #expect(totemSheet.fileName.hasSuffix("Avery 8293.pdf"))
        #expect(StorePickPrint.tableStickers.startMessage(count: 1, copies: 4, stock: .clear).contains("on Avery 94506 clear"))
        #expect(StorePickPrint.tableStickers.startMessage(count: 1, copies: 4).contains("on Avery 8293"))
    }

    @Test func tableStickersComeSeveralToAStore() {
        let twelve = RoundLabelSheet(design: .table, venueIds: ["a", "b"], startAt: 1, copies: 12)
        #expect(twelve.queryParams["copies"] == "12")
        #expect(twelve.labelCount == 24)
        #expect(twelve.sheetCount == 2)
        #expect(twelve.fileName == "FavCircles table stickers - 2 stores, 12 each - Avery 8293.pdf")
        #expect(RoundLabelSheet(design: .table, venueIds: ["a"], startAt: 1, copies: 20).sheetCount == 1)
        // A Totem has one base: copies never reach its print
        let totemSheet = RoundLabelSheet(design: .totem, venueIds: ["a"], startAt: 1, copies: 5)
        #expect(totemSheet.queryParams["copies"] == nil)
        #expect(totemSheet.labelCount == 1)
        #expect(totemSheet.fileName == "FavCircles Totem labels - 1 store - Avery 8293.pdf")
    }

    @Test func copiesAreOneToAHundredAndFourHundredInAll() {
        #expect(RoundLabelSheet.copies(from: " 12 ", stores: 1) == 12)
        #expect(RoundLabelSheet.copies(from: "100", stores: 4) == 100)
        #expect(RoundLabelSheet.copies(from: "100", stores: 5) == nil)
        #expect(RoundLabelSheet.copies(from: "80", stores: 5) == 80)
        #expect(RoundLabelSheet.copies(from: "0", stores: 1) == nil)
        #expect(RoundLabelSheet.copies(from: "101", stores: 1) == nil)
        #expect(RoundLabelSheet.copies(from: "x", stores: 1) == nil)
        #expect(RoundLabelSheet.copies(from: nil, stores: 1) == nil)
        #expect(RoundLabelSheet.maxCopies(stores: 1) == 100)
        #expect(RoundLabelSheet.maxCopies(stores: 5) == 80)
        #expect(RoundLabelSheet.maxCopies(stores: 100) == 4)
        #expect(StorePickPrint.tableStickers.copiesMessage(count: 1).contains("this store"))
        #expect(StorePickPrint.tableStickers.copiesMessage(count: 5).contains("each of the 5 stores"))
        #expect(StorePickPrint.tableStickers.copiesMessage(count: 5).contains("up to 80"))
        #expect(StorePickPrint.tableStickers.startMessage(count: 1, copies: 12).contains("12 round stickers, all for one store"))
        #expect(StorePickPrint.tableStickers.startMessage(count: 2, copies: 12).contains("24 round stickers, 12 for each of 2 stores"))
    }

    @Test func startPositionIsOneToTwenty() {
        #expect(RoundLabelSheet.startPosition(from: " 7 ") == 7)
        #expect(RoundLabelSheet.startPosition(from: "20") == 20)
        #expect(RoundLabelSheet.startPosition(from: "0") == nil)
        #expect(RoundLabelSheet.startPosition(from: "21") == nil)
        #expect(RoundLabelSheet.startPosition(from: "x") == nil)
        #expect(RoundLabelSheet.startPosition(from: nil) == nil)
    }

    @Test func fileNameSaysWhatAndTheStock() {
        #expect(totem(["a"]).fileName == "FavCircles Totem labels - 1 store - Avery 8293.pdf")
        #expect(totem(["a", "b"]).fileName == "FavCircles Totem labels - 2 stores - Avery 8293.pdf")
        #expect(RoundLabelSheet(design: .table, venueIds: ["a", "b"]).fileName == "FavCircles table stickers - 2 stores - Avery 8293.pdf")
    }

    @Test func pickerLimitsFollowTheSheet() {
        #expect(StorePickPrint.windowStickers.perSheet == 24)
        #expect(StorePickPrint.windowStickers.roundDesign == nil)
        for pick in [StorePickPrint.totemLabels, .tableStickers] {
            #expect(pick.perSheet == 20)
            #expect(pick.maxStores == 100)
            #expect(pick.startMessage(count: 1).contains("Avery 8293"))
        }
        #expect(StorePickPrint.totemLabels.roundDesign == .totem)
        #expect(StorePickPrint.tableStickers.roundDesign == .table)
        #expect(StorePickPrint.totemLabels.startTitle == "Start at label #")
        #expect(StorePickPrint.tableStickers.startTitle == "Start at sticker #")
        #expect(StorePickPrint.tableStickers.startMessage(count: 2).contains("2 round stickers"))
    }

    @Test func cupSleeveLabelsAreTenToASheetWithSeveralPerStore() {
        let sheet = RoundLabelSheet(design: .sleeve, venueIds: ["a", "b"], startAt: 3, copies: 12)
        #expect(RoundLabelSheet.Design.sleeve.endpoint == "rewards/stickers/sleeves")
        #expect(sheet.queryParams == ["venueIds": "a,b", "startAt": "3", "copies": "12"])
        #expect(sheet.labelCount == 24)
        #expect(sheet.sheetCount == 3)   // 2 spots skipped + 24 labels = 26 → 3 sheets of 10
        #expect(sheet.fileName == "FavCircles cup sleeve labels - 2 stores, 12 each - Avery 5163.pdf")
        #expect(RoundLabelSheet.startPosition(from: "10", design: .sleeve) == 10)
        #expect(RoundLabelSheet.startPosition(from: "11", design: .sleeve) == nil)
        #expect(RoundLabelSheet.maxCopies(stores: 8, design: .sleeve) == 50)

        let pick = StorePickPrint.sleeveLabels
        #expect(pick.roundDesign == .sleeve)
        #expect(pick.asksCopies)
        #expect(!pick.asksStock)
        #expect(pick.perSheet == 10)
        #expect(pick.startTitle == "Start at label #")
        #expect(pick.copiesMessage(count: 1).contains("One label for every cup sleeve. How many for this store? A sheet holds 10; up to 100."))
        #expect(pick.startMessage(count: 2, copies: 12).contains("24 cup sleeve labels, 12 for each of 2 stores, on Avery 5163"))
    }

    @Test func tableTentsAreFourToASheetWithSeveralPerStore() {
        let sheet = RoundLabelSheet(design: .tent, venueIds: ["a", "b"], startAt: 3, copies: 6)
        #expect(RoundLabelSheet.Design.tent.endpoint == "rewards/stickers/tents")
        #expect(sheet.queryParams == ["venueIds": "a,b", "startAt": "3", "copies": "6"])
        #expect(sheet.labelCount == 12)
        #expect(sheet.sheetCount == 4)   // 2 spots skipped + 12 tents = 14 → 4 sheets of 4
        #expect(sheet.fileName == "FavCircles table tents - 2 stores, 6 each - Avery 5302.pdf")
        // Clear stock is a table-sticker choice only
        #expect(RoundLabelSheet(design: .tent, venueIds: ["a"], stock: .clear).queryParams["stock"] == nil)

        #expect(RoundLabelSheet.startPosition(from: "4", design: .tent) == 4)
        #expect(RoundLabelSheet.startPosition(from: "5", design: .tent) == nil)
        #expect(RoundLabelSheet.startPosition(from: "20") == 20)
        #expect(RoundLabelSheet.copies(from: "100", stores: 2, design: .tent) == 100)
        #expect(RoundLabelSheet.copies(from: "100", stores: 3, design: .tent) == nil)
        #expect(RoundLabelSheet.maxCopies(stores: 5, design: .tent) == 40)

        let pick = StorePickPrint.tableTents
        #expect(pick.roundDesign == .tent)
        #expect(pick.perSheet == 4)
        #expect(pick.asksCopies)
        #expect(!pick.asksStock)
        #expect(StorePickPrint.tableStickers.asksStock)
        #expect(!StorePickPrint.totemLabels.asksCopies)
        #expect(!StorePickPrint.windowStickers.asksCopies)
        #expect(pick.startTitle == "Start at tent #")
        #expect(pick.copiesMessage(count: 3).contains("A sheet holds 4; up to 66."))
        #expect(pick.startMessage(count: 2, copies: 6).contains("12 small table tents, 6 for each of 2 stores, on Avery 5302"))
        #expect(pick.startMessage(count: 1).contains("1 small table tent, one per store"))
    }
}
