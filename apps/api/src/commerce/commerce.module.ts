import {CostHistoryController,CostHistoryService} from "./cost-history";
import {ProductCatalogController,ProductCatalogService} from "./product-catalog";
import {KitCostController,KitCostService} from "./kit-cost";
import {KitCompositionController,KitCompositionService} from "./kit-revisions";
import { TechnicalSheetController, TechnicalSheetService } from "./technical-sheet";
import { PosController, PosService } from "./pos";
import { PosReportsController, PosReportsService } from "./pos-reports";
import { PosSalesController, PosSalesService } from "./pos-sales";
import { PosRefundsController, PosRefundsService } from "./pos-refunds";
import {SalesOrderEditController,SalesOrderEditService} from "./order-edit";
import { OrderClosingController, OrderClosingService } from "./order-closing";
import {StockAgingController,StockAgingService} from "./stock-aging";
import {PriceHistoryController,PriceHistoryService} from "./price-history";
import {ProductBrandsController,ProductBrandsService,ProductCategoriesController,ProductCategoriesService} from "./product-categories";
import {RestockController,RestockService} from "./restock";
import { StockOverviewController, StockOverviewService } from "./stock-overview";
import { LegacyStockMovementsController } from "./legacy-stock-movements";
import { LegacySuppliersController } from "./legacy-suppliers";
import {CommercialInsightsController,CommercialInsightsService} from "./commercial-insights";
import {StockAdjustmentsController,StockAdjustmentsService} from "./stock-adjustments";
import {SalesMonitorController,SalesMonitorService} from "./sales-monitor";
import {PurchasesController,PurchasesService} from "./purchases";
import {SalesOrdersController,SalesOrdersService} from "./sales-orders";
import { SalesIndicatorsController, SalesIndicatorsService } from "./sales-indicators";
import { ShippingController, ShippingService } from "./shipping";
import {QuoteOrderController,QuoteOrderService} from "./quote-order";
import {QuotasModule} from "../quotas/quotas.module";
import {FinanceModule} from "../finance/finance.module";
import {ExpensesModule} from "../expenses/expenses.module";
import {ServiceQuotesController,PublicQuoteApprovalController,ServiceQuotesService} from "./service-quotes";
import {ServiceCatalogController,ServiceCatalogService} from "./service-catalog";
import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { CommerceController } from "./commerce.controller";
import { CommerceService } from "./commerce.service";
@Module({
  imports: [PrismaModule,QuotasModule,FinanceModule,ExpensesModule],
  controllers: [PosReportsController,PosRefundsController,PosSalesController,PosController,TechnicalSheetController,KitCompositionController,SalesOrderEditController,OrderClosingController,StockAgingController,PriceHistoryController,KitCostController,ProductBrandsController,ProductCategoriesController,CostHistoryController,ProductCatalogController,RestockController,StockOverviewController,LegacyStockMovementsController,CommercialInsightsController,SalesIndicatorsController,StockAdjustmentsController,SalesMonitorController,PurchasesController,LegacySuppliersController,ShippingController,SalesOrdersController,QuoteOrderController,ServiceQuotesController,PublicQuoteApprovalController,CommerceController,ServiceCatalogController],
  providers: [PosReportsService,PosSalesService,PosRefundsService,PosService,TechnicalSheetService,KitCompositionService,SalesOrderEditService,OrderClosingService,StockAgingService,PriceHistoryService,KitCostService,ProductBrandsService,ProductCategoriesService,CostHistoryService,ProductCatalogService,RestockService,StockOverviewService,CommercialInsightsService,SalesIndicatorsService,StockAdjustmentsService,SalesMonitorService,PurchasesService,ShippingService,SalesOrdersService,QuoteOrderService,ServiceQuotesService,CommerceService,ServiceCatalogService],
})
export class CommerceModule {}
