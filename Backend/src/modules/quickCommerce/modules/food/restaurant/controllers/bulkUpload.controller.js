import { sendResponse, sendError } from '../../../../utils/response.js';
import { exportBulkMenu, generateBulkMenuTemplate, processBulkMenuUpload } from '../services/bulkUpload.service.js';
import { FoodRestaurant } from '../models/restaurant.model.js';
import categoryRows from '../services/bulkUploadCategories.js';

const usesCatalog = async (id) => (await FoodRestaurant.findById(id).select('storeType').lean())?.storeType !== 'pharmacy';

export const getCatalogCategoriesController = async (req, res, next) => {
    try {
        const categories = (await usesCatalog(req.user.userId)) ? categoryRows : null;
        return sendResponse(res, 200, 'Catalog categories', { categories });
    } catch (error) {
        next(error);
    }
};
export const downloadBulkMenuTemplateController = async (req, res, next) => {
    try {
        const workbook = await generateBulkMenuTemplate({ catalog: await usesCatalog(req.user.userId) });
        
        res.setHeader(
            'Content-Type',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        res.setHeader(
            'Content-Disposition',
            'attachment; filename=Bulk_Menu_Template.xlsx'
        );

        return workbook.xlsx.write(res).then(() => {
            res.status(200).end();
        });
    } catch (error) {
        next(error);
    }
};

export const uploadBulkMenuController = async (req, res, next) => {
    try {
        if (!req.file) {
            return sendError(res, 400, 'Please upload an Excel file (.xlsx)');
        }

        const restaurantId = req.user?.userId;
        const results = await processBulkMenuUpload(restaurantId, req.file.buffer);

        return sendResponse(res, 200, 'Bulk upload completed', results);
    } catch (error) {
        next(error);
    }
};

export const uploadAdminBulkMenuController = async (req, res, next) => {
    try {
        if (!req.file) {
            return sendError(res, 400, 'Please upload an Excel file (.xlsx)');
        }

        const restaurantId = req.body?.restaurantId;
        if (!restaurantId) {
            return sendError(res, 400, 'restaurantId is required');
        }

        const results = await processBulkMenuUpload(restaurantId, req.file.buffer, {
            approvalStatus: 'approved',
        });

        return sendResponse(res, 200, 'Bulk upload completed', results);
    } catch (error) {
        next(error);
    }
};

export const exportBulkMenuController = async (req, res, next) => {
    try {
        const workbook = await exportBulkMenu(req.user.userId, { catalog: await usesCatalog(req.user.userId) });
        res.attachment('quick-commerce-inventory.xlsx');
        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        next(error);
    }
};
