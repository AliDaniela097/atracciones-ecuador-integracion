import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { WebhooksService } from './webhooks.service.js';
import { AuthGuard, Roles } from '../auth/auth.guard.js';

/** Panel de administración · pestaña Webhooks (solo rol ADMIN). */
@Controller('admin/webhooks') @UseGuards(AuthGuard) @Roles('ADMIN')
export class WebhooksController {
  constructor(@Inject(WebhooksService) private w: WebhooksService) {}
  @Get('suscripciones') suscripciones() { return this.w.listarSuscripciones(); }
  @Post('suscripciones') crear(@Body() b: any) { return this.w.crear(b); }
  @Patch('suscripciones/:id') cambiar(@Param('id', ParseIntPipe) id: number, @Body() b: any) { return this.w.cambiar(id, b); }
  @Delete('suscripciones/:id') eliminar(@Param('id', ParseIntPipe) id: number) { return this.w.eliminar(id); }
  @Get('entregas') entregas(@Query() q: any) { return this.w.listarEntregas(q); }
  @Post('entregas/:id/reintentar') @HttpCode(200) reintentar(@Param('id', ParseIntPipe) id: number) { return this.w.reintentar(id); }
}
