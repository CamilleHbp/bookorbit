import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, DefaultValuePipe, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ReadingOrderService } from '../collection/reading-order.service';
import { StepProgress } from '../collection/reading-order.dto';
import { KoreaderAuthGuard } from './koreader-auth.guard';
@Public()
@UseGuards(KoreaderAuthGuard)
@Controller('koreader/plugin/catalog/collections/:id/order')
export class KoreaderOrderController {
  constructor(private readonly order: ReadingOrderService) {}
  @Get() list(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: RequestUser,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
  ) {
    return this.order.list(id, user, offset);
  }
  @Post('progress') save(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser, @Body() dto: StepProgress) {
    return this.order.save(id, user, dto);
  }
}
