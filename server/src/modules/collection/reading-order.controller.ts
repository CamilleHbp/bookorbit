import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, DefaultValuePipe } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ReadingOrderService } from './reading-order.service';
import { StepEdit, StepProgress } from './reading-order.dto';
@Controller('collections/:id/order')
export class ReadingOrderController {
  constructor(private readonly order: ReadingOrderService) {}
  @Get() list(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: RequestUser,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
  ) {
    return this.order.list(id, user, offset);
  }
  @Get('editions/:book') editions(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: RequestUser,
    @Param('book', ParseIntPipe) book: number,
    @Query('file', new ParseIntPipe({ optional: true })) file?: number,
  ) {
    return this.order.editions(id, user, book, file);
  }
  @Post() edit(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser, @Body() dto: StepEdit) {
    return this.order.edit(id, user, dto);
  }
  @Post('progress') save(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser, @Body() dto: StepProgress) {
    return this.order.save(id, user, dto);
  }
}
